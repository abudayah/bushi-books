/// <reference types="vite/client" />

import { fetchAuthSession } from 'aws-amplify/auth';
import type {
  ActivationCodeRecord,
  ActivationGroupRecord,
  AiCapabilities,
  BuiltinSkillConfig,
  InstallationMode,
  InstallationRecord,
  ModelRoutingConfig,
  ServerConfig,
  TeacherSkillLogRecord,
  FeedbackRecord,
  UsageLogRecord,
  VerifiedReferenceEntry,
} from '../amplify/functions/api/core/types';

export interface AmplifyOutputsLike {
  custom?: {
    apiUrl?: string;
    region?: string;
  };
  [key: string]: unknown;
}

const outputModules = import.meta.glob('../amplify_outputs.json', {
  eager: true,
}) as Record<string, { default?: AmplifyOutputsLike } & AmplifyOutputsLike>;

export function getAmplifyOutputs(): AmplifyOutputsLike | null {
  const entry = Object.values(outputModules)[0];
  if (!entry) return null;
  const candidate = entry.default ?? entry;
  if (!candidate || typeof candidate !== 'object' || Object.keys(candidate).length === 0) {
    return null;
  }
  return candidate;
}

export function getApiBaseUrl(): string {
  const outputs = getAmplifyOutputs();
  const raw = outputs?.custom?.apiUrl || import.meta.env.VITE_API_URL || '';
  return raw.replace(/\/+$/, '');
}

async function getAuthToken(): Promise<string> {
  const session = await fetchAuthSession();
  const token =
    session.tokens?.idToken?.toString() ?? session.tokens?.accessToken?.toString();
  if (!token) {
    throw new Error('No Cognito auth token available. Please sign in again.');
  }
  return token;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new Error(
      'Admin API URL is not configured. Generate amplify_outputs.json or set VITE_API_URL.',
    );
  }

  const token = await getAuthToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as {
        error?: string | { code?: string; message?: string };
        message?: string;
      };
      const extractedError =
        typeof data?.error === 'object' && data.error !== null
          ? data.error.message
          : data?.error;
      message = extractedError || data?.message || message;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) message = text;
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export interface UsageAggregateBucket {
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export type PublicInstallation = Omit<InstallationRecord, 'tokenHash'>;
export type PublicActivationCode = Omit<ActivationCodeRecord, 'codeHash'>;

/** Admin view of a code: the hash is exposed as `codeId` for routes/keys only, never as a usable code. */
export interface AdminGroupCode extends PublicActivationCode {
  codeId: string;
}

/** Admin view of an activation group with its shared quota and linked codes/devices. */
export interface AdminGroupSummary extends ActivationGroupRecord {
  todayQuota: {
    books: { used: number; limit: number };
    secondary: { used: number; limit: number };
  };
  installationCount: number;
  activeInstallations: number;
  codes: AdminGroupCode[];
  installations: PublicInstallation[];
}

export interface AdminSummaryResponse {
  overview: {
    todayUtc: string;
    booksGeneratedToday: number;
    aiCallsToday: number;
    errorsLast24Hours: number;
  };
  groups: {
    total: number;
    active: number;
    paused: number;
    revoked: number;
    list: AdminGroupSummary[];
  };
  installations: {
    total: number;
    active: number;
    revoked: number;
  };
  codes: {
    total: number;
    redeemed: number;
    revoked: number;
  };
  usage: {
    totals: UsageAggregateBucket;
    byTask: Record<string, UsageAggregateBucket>;
    byDay: Record<string, UsageAggregateBucket>;
    recent: UsageLogRecord[];
    recentErrors: UsageLogRecord[];
  };
  telemetry: {
    recentCount: number;
  };
  teacherSkillLogs: TeacherSkillLogRecord[];
}

export interface CreateCodeInput {
  label?: string;
  mode?: InstallationMode;
  dailyBookLimit?: number;
  dailySecondaryLimit?: number;
}

export interface CreateCodeResponse {
  /** Plaintext code, returned only once at creation time. */
  code: string;
  codePreview: string;
  codeId: string;
  activationGroupId: string;
  label: string;
  mode: InstallationMode;
  dailyBookLimit: number;
  dailySecondaryLimit: number;
  createdAt: string;
}

export interface UpdateGroupInput {
  label?: string;
  revoked?: boolean;
  redemptionsPaused?: boolean;
  dailyBookLimit?: number;
  dailySecondaryLimit?: number;
  developerModeEnabled?: boolean;
  capabilities?: Partial<AiCapabilities>;
}

export interface RotateCodeResponse {
  /** Plaintext code, returned only once at rotation time. */
  code: string;
  codePreview: string;
  codeId: string;
  activationGroupId: string;
  createdAt: string;
}

export interface UpdateCodeInput {
  label?: string;
  redemptionsPaused?: boolean;
  revoked?: boolean;
}

export interface UpdateInstallationInput {
  mode?: InstallationMode;
  dailyBookLimit?: number;
  dailySecondaryLimit?: number;
  revoked?: boolean;
  label?: string;
  displayName?: string;
  /** Adult/organizer contact correction; validated server-side like activation. */
  email?: string;
  developerModeEnabled?: boolean;
}

export interface UpdateConfigInput {
  routing?: ModelRoutingConfig;
  builtinSkills?: BuiltinSkillConfig[];
  verifiedReferences?: VerifiedReferenceEntry[];
  features?: ServerConfig['features'];
}

export interface AdminExportResponse {
  exportedAt: string;
  configVersion: number;
  usage: AdminSummaryResponse['usage'];
  telemetry: unknown;
  teacherSkillLogs: TeacherSkillLogRecord[];
}

export function fetchAdminSummary(): Promise<AdminSummaryResponse> {
  return request<AdminSummaryResponse>('/admin/summary');
}

export function createActivationCode(input: CreateCodeInput): Promise<CreateCodeResponse> {
  return request<CreateCodeResponse>('/admin/codes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateActivationGroup(
  id: string,
  patch: UpdateGroupInput,
): Promise<{ group: ActivationGroupRecord }> {
  return request<{ group: ActivationGroupRecord }>(
    `/admin/groups/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(patch),
    },
  );
}

export function rotateActivationGroupCode(id: string): Promise<RotateCodeResponse> {
  return request<RotateCodeResponse>(
    `/admin/groups/${encodeURIComponent(id)}/rotate`,
    { method: 'POST' },
  );
}

export function updateActivationCode(
  codeId: string,
  patch: UpdateCodeInput,
): Promise<{ code: AdminGroupCode }> {
  return request<{ code: AdminGroupCode }>(
    `/admin/codes/${encodeURIComponent(codeId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(patch),
    },
  );
}

export function updateInstallation(
  id: string,
  patch: UpdateInstallationInput,
): Promise<{ installation: PublicInstallation }> {
  return request<{ installation: PublicInstallation }>(
    `/admin/installations/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(patch),
    },
  );
}

export function fetchAdminConfig(): Promise<{ config: ServerConfig }> {
  return request<{ config: ServerConfig }>('/admin/config');
}

export function updateAdminConfig(
  patch: UpdateConfigInput,
): Promise<{ config: ServerConfig }> {
  return request<{ config: ServerConfig }>('/admin/config', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export interface RoutingTestResult {
  ok: boolean;
  provider: 'alibaba' | 'gemini';
  model?: string;
  status: number;
  durationMs: number;
  message: string;
}

export function testAdminRouting(payload: {
  provider: 'alibaba' | 'gemini';
  model?: string;
  baseUrl?: string;
}): Promise<RoutingTestResult> {
  return request<RoutingTestResult>('/admin/routing/test', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchAdminExport(): Promise<AdminExportResponse> {
  return request<AdminExportResponse>('/admin/export');
}

export function fetchAdminFeedback(): Promise<{ feedback: FeedbackRecord[] }> {
  return request<{ feedback: FeedbackRecord[] }>('/admin/feedback');
}
