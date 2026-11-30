import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeCompiledSkill } from '../../shared/customSkills';
import type { CompiledCustomSkill } from '../../shared/types';
import { decryptSecret, encryptSecret, type SecretStorageAdapter } from '../security/secrets';
import {
  CloudConfigCache,
  normalizeQuota,
  readJsonFile,
  writeJsonFileAtomic,
  type CachedCloudConfig,
  type CloudConfig,
  type CloudMode,
  type QuotaInfo,
} from './configCache';
import { CloudEventQueue, type CloudEvent, type CloudEventInput, type FlushResult } from './eventQueue';

/** Minimal fetch shape so the client stays injectable and testable without DOM lib types. */
export interface CloudHttpResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<CloudHttpResponse>;

export type CloudTask = 'outline' | 'story' | 'cover' | 'page_image' | 'tts' | 'explain';

export interface CloudGenerateRequest {
  task: CloudTask;
  bookId?: string;
  messages?: Array<{ role: string; content: string }>;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  prompt?: string;
  negativePrompt?: string;
  size?: string;
  text?: string;
  voice?: string;
}

export interface CloudGenerateResult {
  quota: QuotaInfo | null;
  [key: string]: unknown;
}

export interface CloudCompileResult {
  skillId: string;
  compiled: CompiledCustomSkill | string;
  model: string;
  quota: QuotaInfo | null;
}

export interface ActivateParams {
  apiBaseUrl: string;
  code: string;
  label?: string;
  appVersion?: string;
  os?: string;
}

export interface CloudStatus {
  activated: boolean;
  mode: CloudMode | null;
  label: string | null;
  apiBaseUrl: string | null;
  quota: QuotaInfo | null;
  revoked: boolean;
  configVersion: string | number | null;
}

export class CloudApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'CloudApiError';
  }
}

export class CloudQuotaError extends CloudApiError {
  constructor(
    message: string,
    readonly quota: QuotaInfo | null,
  ) {
    super(message, 429, 'quota_exceeded');
    this.name = 'CloudQuotaError';
  }
}

export class CloudRevokedError extends CloudApiError {
  constructor(message = 'This installation has been revoked. Please activate again with a new code.') {
    super(message, 403, 'revoked');
    this.name = 'CloudRevokedError';
  }
}

interface ActivationRecord {
  installationId: string;
  mode: CloudMode;
  label: string;
  apiBaseUrl: string;
  /** Encrypted via safeStorage (encryptSecret); never exposed to the renderer. */
  token: string;
  revoked: boolean;
  activatedAt: string;
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function parseRecord(input: unknown): ActivationRecord | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  if (typeof raw.installationId !== 'string' || !raw.installationId) return null;
  if (typeof raw.token !== 'string' || !raw.token) return null;
  if (typeof raw.apiBaseUrl !== 'string' || !raw.apiBaseUrl) return null;
  return {
    installationId: raw.installationId,
    mode: raw.mode === 'family' ? 'family' : 'teacher',
    label: typeof raw.label === 'string' ? raw.label : '',
    apiBaseUrl: raw.apiBaseUrl,
    token: raw.token,
    revoked: raw.revoked === true,
    activatedAt: typeof raw.activatedAt === 'string' ? raw.activatedAt : '',
  };
}

async function parseBody(res: CloudHttpResponse): Promise<Record<string, unknown>> {
  try {
    const body = await res.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function serverMessage(body: Record<string, unknown>): string | null {
  const error = body.error;
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === 'string' && message) return message;
  }
  return typeof body.message === 'string' && body.message ? body.message : null;
}

function quotaMessage(quota: QuotaInfo | null): string {
  if (!quota) return 'The daily cloud limit has been reached. Please try again after it resets.';
  const resets = quota.resetsAt ? ` It resets at ${quota.resetsAt}.` : '';
  return `You've reached today's cloud book limit (${quota.books.used}/${quota.books.limit}).${resets}`;
}

export interface CloudClientOptions {
  userDataDir: string;
  fetch?: FetchLike;
  secretAdapter?: SecretStorageAdapter | null;
  now?: () => Date;
  appVersion?: string;
  os?: string;
  timeoutMs?: number;
  autoFlush?: boolean;
}

export class CloudClient {
  private readonly userDataDir: string;
  private readonly fetchImpl: FetchLike;
  private readonly secretAdapter: SecretStorageAdapter | null | undefined;
  private readonly now: () => Date;
  private readonly appVersion?: string;
  private readonly os?: string;
  private readonly timeoutMs: number;
  private readonly configCache: CloudConfigCache;
  private readonly queue: CloudEventQueue;
  private record: ActivationRecord | null = null;
  private recordLoaded = false;

  constructor(options: CloudClientOptions) {
    this.userDataDir = options.userDataDir;
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
    // undefined lets encryptSecret/decryptSecret lazily resolve Electron safeStorage per call; explicit null keeps plaintext.
    this.secretAdapter = options.secretAdapter;
    this.now = options.now ?? (() => new Date());
    this.appVersion = options.appVersion;
    this.os = options.os;
    this.timeoutMs = options.timeoutMs ?? 180000;
    this.configCache = new CloudConfigCache(options.userDataDir, this.now);
    this.queue = new CloudEventQueue({
      userDataDir: options.userDataDir,
      now: this.now,
      autoFlush: options.autoFlush ?? true,
      sender: async (events) => {
        const record = this.activation();
        const token = this.token();
        if (!record || !token) throw new Error('Cloud installation is not activated');
        const res = await this.request(record.apiBaseUrl, '/events', {
          method: 'POST',
          token,
          body: { events },
        });
        if (!res.ok) throw new CloudApiError(`Event upload failed (${res.status})`, res.status);
      },
    });
  }

  get activationFile(): string {
    return join(this.userDataDir, 'cloud-activation.json');
  }

  isActivated(): boolean {
    return this.token().length > 0;
  }

  getStatus(): CloudStatus {
    const record = this.activation();
    const cached = this.configCache.load();
    const version = cached?.config.version;
    return {
      activated: this.isActivated(),
      mode: record?.mode ?? null,
      label: record?.label ?? null,
      apiBaseUrl: record?.apiBaseUrl ?? null,
      quota: cached?.quota ?? null,
      revoked: record?.revoked ?? false,
      configVersion: typeof version === 'string' || typeof version === 'number' ? version : null,
    };
  }

  async activate(params: ActivateParams): Promise<CloudStatus> {
    const apiBaseUrl = normalizeBaseUrl(params.apiBaseUrl ?? '');
    const code = typeof params.code === 'string' ? params.code.trim() : '';
    if (!apiBaseUrl) throw new CloudApiError('A cloud API base URL is required.', 0);
    if (!code) throw new CloudApiError('Enter an activation code to continue.', 0);
    const body: Record<string, unknown> = { code };
    if (params.label) body.label = params.label;
    const appVersion = params.appVersion ?? this.appVersion;
    const os = params.os ?? this.os;
    if (appVersion) body.appVersion = appVersion;
    if (os) body.os = os;
    const res = await this.request(apiBaseUrl, '/activate', { method: 'POST', body });
    if (!res.ok) {
      const parsed = await parseBody(res);
      const fallback =
        res.status === 404
          ? 'That activation code was not found. Double-check it and try again.'
          : res.status === 409
            ? 'That activation code has already been used on another device.'
            : 'That activation code is not valid. Double-check it and try again.';
      throw new CloudApiError(serverMessage(parsed) ?? fallback, res.status);
    }
    const parsed = await parseBody(res);
    const installationId = typeof parsed.installationId === 'string' ? parsed.installationId : '';
    const token = typeof parsed.token === 'string' ? parsed.token : '';
    if (!installationId || !token) {
      throw new CloudApiError('The cloud server returned an invalid activation response.', res.status);
    }
    const record: ActivationRecord = {
      installationId,
      mode: parsed.mode === 'family' ? 'family' : 'teacher',
      label: typeof parsed.label === 'string' ? parsed.label : (params.label ?? ''),
      apiBaseUrl,
      token: encryptSecret(token, this.secretAdapter),
      revoked: false,
      activatedAt: this.now().toISOString(),
    };
    this.record = record;
    this.recordLoaded = true;
    this.persistRecord(record);
    const quota = normalizeQuota(parsed.quota);
    if (quota) this.configCache.setQuota(quota);
    return this.getStatus();
  }

  deactivate(): void {
    this.record = null;
    this.recordLoaded = true;
    try {
      rmSync(this.activationFile, { force: true });
    } catch {
      /* ignore */
    }
    this.configCache.clear();
    this.queue.clear();
  }

  clearActivation(): void {
    this.deactivate();
  }

  async syncConfig(): Promise<CachedCloudConfig | null> {
    const record = this.activation();
    const token = this.token();
    if (!record || !token) throw new CloudApiError('Cloud is not activated on this device.', 0);
    const cached = this.configCache.load();
    let res: CloudHttpResponse;
    try {
      res = await this.request(record.apiBaseUrl, '/config', {
        method: 'GET',
        token,
        etag: cached?.etag ?? undefined,
      });
    } catch (err) {
      if (err instanceof CloudApiError && err.status === 0) return cached;
      throw err;
    }
    if (res.status === 304) return cached;
    if (res.ok) {
      const parsed = await parseBody(res);
      const config =
        parsed.config && typeof parsed.config === 'object' && !Array.isArray(parsed.config)
          ? (parsed.config as CloudConfig)
          : {};
      const saved = this.configCache.save({
        config,
        etag: res.headers.get('etag'),
        quota: normalizeQuota(parsed.quota),
      });
      if (record.revoked) {
        record.revoked = false;
        this.persistRecord(record);
      }
      return saved;
    }
    if (res.status === 401 || res.status === 403) {
      this.markRevoked();
      throw new CloudRevokedError();
    }
    throw new CloudApiError(`Config sync failed (${res.status}).`, res.status);
  }

  getCachedConfig(): CachedCloudConfig | null {
    return this.configCache.load();
  }

  async generate(request: CloudGenerateRequest): Promise<CloudGenerateResult> {
    const res = await this.authedRequest('/generate', { method: 'POST', body: { ...request } });
    const parsed = await parseBody(res);
    const quota = normalizeQuota(parsed.quota);
    if (quota) this.configCache.setQuota(quota);
    if (res.ok) return { ...parsed, quota };
    throw this.apiError(res, parsed, quota);
  }

  async compileSkill(rawText: string): Promise<CloudCompileResult> {
    const res = await this.authedRequest('/skills/compile', { method: 'POST', body: { rawText } });
    const parsed = await parseBody(res);
    const quota = normalizeQuota(parsed.quota);
    if (quota) this.configCache.setQuota(quota);
    if (!res.ok) throw this.apiError(res, parsed, quota);
    return {
      skillId: typeof parsed.skillId === 'string' ? parsed.skillId : '',
      compiled:
        typeof parsed.compiled === 'string' ? parsed.compiled : normalizeCompiledSkill(parsed.compiled, rawText),
      model: typeof parsed.model === 'string' ? parsed.model : '',
      quota,
    };
  }

  enqueueEvent(event: CloudEventInput): CloudEvent | null {
    const record = this.activation();
    if (!record || !this.token()) return null;
    return this.queue.enqueue({
      ...event,
      mode: event.mode ?? record.mode,
      appVersion: event.appVersion ?? this.appVersion,
      os: event.os ?? this.os,
    });
  }

  flushEvents(): Promise<FlushResult> {
    return this.queue.flush();
  }

  private activation(): ActivationRecord | null {
    if (this.recordLoaded) return this.record;
    this.recordLoaded = true;
    const record = parseRecord(readJsonFile<unknown>(this.activationFile));
    if (!record) return null;
    const { value, needsMigration } = decryptSecret(record.token, this.secretAdapter);
    if (!value) return null;
    if (needsMigration) {
      record.token = encryptSecret(value, this.secretAdapter);
      this.persistRecord(record);
    }
    this.record = record;
    return record;
  }

  private token(): string {
    const record = this.activation();
    if (!record) return '';
    return decryptSecret(record.token, this.secretAdapter).value;
  }

  private persistRecord(record: ActivationRecord): void {
    try {
      writeJsonFileAtomic(this.activationFile, record);
    } catch {
      /* Activation stays in memory if the disk is unavailable. */
    }
  }

  private markRevoked(): void {
    const record = this.activation();
    if (!record || record.revoked) return;
    record.revoked = true;
    this.persistRecord(record);
  }

  private async authedRequest(
    path: string,
    init: { method: string; body?: unknown },
  ): Promise<CloudHttpResponse> {
    const record = this.activation();
    const token = this.token();
    if (!record || !token) throw new CloudApiError('Cloud is not activated on this device.', 0);
    return this.request(record.apiBaseUrl, path, { ...init, token });
  }

  private async request(
    baseUrl: string,
    path: string,
    init: { method: string; body?: unknown; token?: string; etag?: string },
  ): Promise<CloudHttpResponse> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    if (init.etag) headers['If-None-Match'] = init.etag;
    try {
      return await this.fetchImpl(`${normalizeBaseUrl(baseUrl)}${path}`, {
        method: init.method,
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new CloudApiError('Could not reach the cloud server. Check your connection and try again.', 0);
    }
  }

  private apiError(
    res: CloudHttpResponse,
    parsed: Record<string, unknown>,
    quota: QuotaInfo | null,
  ): CloudApiError {
    if (res.status === 401 || res.status === 403) {
      this.markRevoked();
      return new CloudRevokedError();
    }
    if (res.status === 429) {
      return new CloudQuotaError(serverMessage(parsed) ?? quotaMessage(quota), quota);
    }
    return new CloudApiError(serverMessage(parsed) ?? `Cloud request failed (${res.status}).`, res.status);
  }
}