import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  accessDeniedMessage,
  canPerform,
  normalizeDisplayName,
  resolveAccess,
  type AiOperation,
} from '../../shared/access';
import { normalizeCompiledSkill } from '../../shared/customSkills';
import { isValidEmail, normalizeEmail } from '../../shared/email';
import type {
  CloudStatus,
  CompiledCustomSkill,
  FeedbackRating,
  FeedbackTag,
  FeedbackType,
  UiLanguage,
} from '../../shared/types';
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

export type CloudTask = 'outline' | 'story' | 'cover' | 'page_image' | 'spot_image' | 'tts' | 'stt' | 'explain' | 'safety';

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
  audioData?: string;
  language?: string;
  /** Optional allowlisted provider/model candidate selected by the local bake-off harness. */
  candidate?: { provider: string; model: string };
  /** Marks an image retry so the server can apply the regeneration entitlement. */
  regenerate?: boolean;
  /** Stable across retries/resumes of the same logical generation. */
  idempotencyKey?: string;
}

export interface CloudGenerateResult {
  quota: QuotaInfo | null;
  [key: string]: unknown;
}

export interface CloudFeedbackPayload {
  type: FeedbackType;
  message: string;
  rating?: FeedbackRating;
  tags?: FeedbackTag[];
  pageIndex?: number;
  screen: string;
  bookId?: string;
  bookTitle?: string;
  language: UiLanguage;
  appVersion?: string;
  os?: string;
  theme?: string;
  colorMode?: string;
  screenshot?: string;
}

export interface CloudCompileResult {
  skillId: string;
  compiled: CompiledCustomSkill | string;
  model: string;
  quota: QuotaInfo | null;
}

export interface ActivateParams {
  code: string;
  displayName: string;
  email: string;
  appVersion?: string;
  os?: string;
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
  activationGroupId: string | null;
  displayName: string;
  /** Legacy pilot fields; preserved so existing installations keep working. */
  mode: CloudMode;
  label: string;
  apiBaseUrl: string;
  /** Encrypted via safeStorage (encryptSecret); never exposed to the renderer. */
  token: string;
  revoked: boolean;
  revokedReason: string | null;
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
  const label = typeof raw.label === 'string' ? raw.label : '';
  return {
    installationId: raw.installationId,
    activationGroupId: typeof raw.activationGroupId === 'string' && raw.activationGroupId ? raw.activationGroupId : null,
    displayName: normalizeDisplayName(raw.displayName) || normalizeDisplayName(label),
    mode: raw.mode === 'family' ? 'family' : 'teacher',
    label,
    apiBaseUrl: raw.apiBaseUrl,
    token: raw.token,
    revoked: raw.revoked === true,
    revokedReason: typeof raw.revokedReason === 'string' && raw.revokedReason ? raw.revokedReason : null,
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

function revocationReason(body: Record<string, unknown>): string {
  const error = body.error;
  const code = error && typeof error === 'object' ? (error as Record<string, unknown>).code : undefined;
  return code === 'group_revoked' || code === 'expired' ? code : 'revoked';
}

function quotaMessage(quota: QuotaInfo | null): string {
  if (!quota) return 'The daily cloud limit has been reached. Please try again after it resets.';
  const resets = quota.resetsAt ? ` It resets at ${quota.resetsAt}.` : '';
  return `You've reached today's cloud book limit (${quota.books.used}/${quota.books.limit}).${resets}`;
}

export interface CloudClientOptions {
  userDataDir: string;
  /** Deployment/build configuration; never a user preference. Existing records keep their own URL. */
  apiBaseUrl?: string;
  fetch?: FetchLike;
  secretAdapter?: SecretStorageAdapter | null;
  now?: () => Date;
  appVersion?: string;
  os?: string;
  timeoutMs?: number;
  autoFlush?: boolean;
  isOnline?: () => boolean;
}

export class CloudClient {
  private readonly userDataDir: string;
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly secretAdapter: SecretStorageAdapter | null | undefined;
  private readonly now: () => Date;
  private readonly appVersion?: string;
  private readonly os?: string;
  private readonly timeoutMs: number;
  private readonly isOnline: () => boolean;
  private readonly configCache: CloudConfigCache;
  private readonly queue: CloudEventQueue;
  private record: ActivationRecord | null = null;
  private recordLoaded = false;

  constructor(options: CloudClientOptions) {
    this.userDataDir = options.userDataDir;
    this.apiBaseUrl = normalizeBaseUrl(options.apiBaseUrl ?? '');
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
    // undefined lets encryptSecret/decryptSecret lazily resolve Electron safeStorage per call; explicit null keeps plaintext.
    this.secretAdapter = options.secretAdapter;
    this.now = options.now ?? (() => new Date());
    this.appVersion = options.appVersion;
    this.os = options.os;
    this.timeoutMs = options.timeoutMs ?? 180000;
    this.isOnline = options.isOnline ?? (() => true);
    this.configCache = new CloudConfigCache(options.userDataDir, this.now);
    this.queue = new CloudEventQueue({
      userDataDir: options.userDataDir,
      now: this.now,
      autoFlush: options.autoFlush ?? true,
      sender: async (events) => {
        const record = this.activation();
        const token = this.token();
        if (!record || !token) throw new Error('Cloud installation is not activated');
        const res = await this.request(this.effectiveBaseUrl(record), '/events', {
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
    const hasCredential = this.isActivated();
    const revoked = record?.revoked ?? false;
    const { accessState, capabilities } = resolveAccess({
      hasCredential,
      revoked,
      serverCapabilities: cached?.config.capabilities,
    });
    return {
      activated: hasCredential,
      accessState,
      capabilities,
      displayName: record?.displayName || null,
      activationGroupId: record?.activationGroupId ?? null,
      online: this.isOnline(),
      revoked,
      revokedReason: record?.revokedReason ?? null,
      mode: record?.mode ?? null,
      label: record?.label ?? null,
      apiBaseUrl: record?.apiBaseUrl ?? null,
      quota: cached?.quota ?? null,
      configVersion: typeof version === 'string' || typeof version === 'number' ? version : null,
    };
  }

  /**
   * Main-process authorization for every billable AI operation. The renderer prompt is a
   * convenience, not the boundary: this fails closed without a credential, config, or network.
   */
  authorizeAiOperation(operation: AiOperation, requireOnline = true): void {
    const record = this.activation();
    if (!record || !this.token()) throw new Error(accessDeniedMessage('activation-required'));
    if (record.revoked) throw new Error(accessDeniedMessage('revoked'));
    if (requireOnline && !this.isOnline()) throw new Error(accessDeniedMessage('offline'));
    const cached = this.configCache.load();
    const { capabilities } = resolveAccess({
      hasCredential: true,
      revoked: false,
      serverCapabilities: cached?.config.capabilities,
    });
    if (!cached || !cached.config.capabilities) throw new Error(accessDeniedMessage('config-unavailable'));
    if (!canPerform(capabilities, operation)) throw new Error(accessDeniedMessage('capability-disabled'));
  }

  async activate(params: ActivateParams): Promise<CloudStatus> {
    const existing = this.activation();
    const apiBaseUrl = normalizeBaseUrl(this.apiBaseUrl || existing?.apiBaseUrl || '');
    if (!apiBaseUrl) {
      throw new CloudApiError('This build of Bushi Books is not set up for activation yet.', 0, 'not_configured');
    }
    const code = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';
    const displayName = normalizeDisplayName(params.displayName);
    if (!code) throw new CloudApiError('Enter an activation code to continue.', 0);
    if (!displayName) throw new CloudApiError('Enter a display name to continue.', 0);
    const email = normalizeEmail(params.email);
    if (!isValidEmail(email)) throw new CloudApiError('Enter a valid contact email to continue.', 0);
    const body: Record<string, unknown> = { code, displayName, email };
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
            ? 'That activation code is not accepting new devices right now.'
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
      activationGroupId:
        typeof parsed.activationGroupId === 'string' && parsed.activationGroupId ? parsed.activationGroupId : null,
      displayName: normalizeDisplayName(parsed.displayName) || displayName,
      mode: parsed.mode === 'family' ? 'family' : 'teacher',
      label: typeof parsed.label === 'string' ? parsed.label : displayName,
      apiBaseUrl,
      token: encryptSecret(token, this.secretAdapter),
      revoked: false,
      revokedReason: null,
      activatedAt: this.now().toISOString(),
    };
    this.record = record;
    this.recordLoaded = true;
    this.persistRecord(record);
    const quota = normalizeQuota(parsed.quota);
    if (quota) this.configCache.setQuota(quota);
    // Seed capabilities so a just-activated install is never stuck waiting for the first config sync.
    if (parsed.capabilities && typeof parsed.capabilities === 'object') {
      this.configCache.save({ config: { ...this.configCache.load()?.config, capabilities: parsed.capabilities } });
    }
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
      res = await this.request(this.effectiveBaseUrl(record), '/config', {
        method: 'GET',
        token,
        etag: cached?.etag ?? undefined,
      });
    } catch (err) {
      if (err instanceof CloudApiError && err.status === 0) return cached;
      throw err;
    }
    if (res.status === 304) {
      // The server confirmed the cached config is current: refresh its timestamp without a new payload.
      return cached ? this.configCache.save({}) : null;
    }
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
      this.markRevoked(revocationReason(await parseBody(res)));
      throw new CloudRevokedError();
    }
    throw new CloudApiError(`Config sync failed (${res.status}).`, res.status);
  }

  getCachedConfig(): CachedCloudConfig | null {
    return this.configCache.load();
  }

  async generate(request: CloudGenerateRequest): Promise<CloudGenerateResult> {
    const idempotencyKey = request.idempotencyKey?.trim() || randomUUID();
    const res = await this.authedRequest('/generate', {
      method: 'POST',
      accept: 'application/json',
      extraHeaders: { 'X-Idempotency-Key': idempotencyKey },
      body: { ...request, idempotencyKey },
    });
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

  async submitFeedback(payload: CloudFeedbackPayload): Promise<void> {
    const res = await this.authedRequest('/feedback', { method: 'POST', body: payload });
    if (!res.ok) {
      const parsed = await parseBody(res);
      throw this.apiError(res, parsed, null);
    }
  }

  enqueueEvent(event: CloudEventInput): CloudEvent | null {
    const record = this.activation();
    if (!record || !this.token()) return null;
    return this.queue.enqueue({
      ...event,
      installationId: event.installationId ?? record.installationId,
      activationGroupId: event.activationGroupId ?? record.activationGroupId ?? undefined,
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

  private markRevoked(reason = 'revoked'): void {
    const record = this.activation();
    if (!record || record.revoked) return;
    record.revoked = true;
    record.revokedReason = reason;
    this.persistRecord(record);
  }

  private effectiveBaseUrl(record: ActivationRecord): string {
    return this.apiBaseUrl || normalizeBaseUrl(record.apiBaseUrl);
  }

  private async authedRequest(
    path: string,
    init: { method: string; body?: unknown; accept?: string; extraHeaders?: Record<string, string> },
  ): Promise<CloudHttpResponse> {
    const record = this.activation();
    const token = this.token();
    if (!record || !token) throw new CloudApiError('Cloud is not activated on this device.', 0);
    return this.request(this.effectiveBaseUrl(record), path, { ...init, token });
  }

  private async request(
    baseUrl: string,
    path: string,
    init: { method: string; body?: unknown; token?: string; etag?: string; accept?: string; extraHeaders?: Record<string, string> },
  ): Promise<CloudHttpResponse> {
    const headers: Record<string, string> = { Accept: init.accept ?? 'application/json', ...(init.extraHeaders ?? {}) };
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
      this.markRevoked(revocationReason(parsed));
      return new CloudRevokedError();
    }
    if (res.status === 429) {
      return new CloudQuotaError(serverMessage(parsed) ?? quotaMessage(quota), quota);
    }
    return new CloudApiError(serverMessage(parsed) ?? `Cloud request failed (${res.status}).`, res.status);
  }
}