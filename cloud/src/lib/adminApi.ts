import type { CostSummary, FunnelSummary, LatencySummaryItem } from '../server/core/cost';
import type { ProviderTestResult } from '../server/core/provider';
import type {
  ActivationGroupRecord,
  AiCapabilities,
  AiProvider,
  BuiltinSkillConfig,
  FeedbackRecord,
  InstallationMode,
  InstallationRecord,
  ServerConfig,
  StoredTelemetryEvent,
  TeacherSkillLogRecord,
  UsageLogRecord,
  VerifiedReferenceEntry,
} from '../server/core/types';

export interface QuotaBucket {
  used: number;
  limit: number;
}

export interface AdminCode {
  codeId: string;
  codePreview: string;
  label: string;
  mode: InstallationMode;
  dailyBookLimit: number;
  activationGroupId?: string;
  redemptionsPaused?: boolean;
  redemptionCount?: number;
  lastRedeemedAt?: string;
  rotatedAt?: string;
  createdAt: string;
  redeemedAt?: string;
  installationId?: string;
  revoked?: boolean;
}

export type AdminInstallation = Omit<InstallationRecord, 'tokenHash'>;

export interface AdminGroup extends ActivationGroupRecord {
  todayQuota: { books: QuotaBucket; secondary: QuotaBucket };
  installationCount: number;
  activeInstallations: number;
  codes: AdminCode[];
  installations: AdminInstallation[];
}

export interface UsageBucket {
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface AdminSummary {
  overview: {
    todayUtc: string;
    booksGeneratedToday: number;
    aiCallsToday: number;
    errorsLast24Hours: number;
  };
  groups: { total: number; active: number; paused: number; revoked: number; list: AdminGroup[] };
  installations: { total: number; active: number; revoked: number };
  codes: { total: number; redeemed: number; revoked: number };
  usage: {
    totals: UsageBucket;
    byTask: Record<string, UsageBucket>;
    byDay: Record<string, UsageBucket>;
    recent: UsageLogRecord[];
    recentErrors: UsageLogRecord[];
  };
  telemetry: { recentCount: number };
  teacherSkillLogs: TeacherSkillLogRecord[];
  costSummary?: CostSummary;
  latencySummary?: LatencySummaryItem[];
  funnelSummary?: FunnelSummary;
}

export interface AdminConfigResponse {
  config: ServerConfig;
  providerCredentials: ProviderCredentialStatus;
}

export interface SessionState {
  authenticated: boolean;
  email: string | null;
  authorized: boolean;
}

export interface IssuedCode {
  code: string;
  codePreview: string;
  codeId: string;
  activationGroupId: string;
  createdAt: string;
}

export type RouteTestResult = ProviderTestResult;
export type ProviderCredentialStatus = Record<AiProvider, boolean>;

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
    cache: 'no-store',
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const envelope = body as { error?: { code?: string; message?: string } } | null;
    throw new AdminApiError(
      response.status,
      envelope?.error?.code ?? 'request_failed',
      envelope?.error?.message ?? `Request failed with status ${response.status}.`,
    );
  }
  return body as T;
}

const put = <T>(path: string, payload: unknown) =>
  request<T>(path, { method: 'PUT', body: JSON.stringify(payload) });

const post = <T>(path: string, payload: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(payload) });

export interface GroupPatch {
  label?: string;
  revoked?: boolean;
  redemptionsPaused?: boolean;
  dailyBookLimit?: number;
  dailySecondaryLimit?: number;
  developerModeEnabled?: boolean;
  capabilities?: Partial<AiCapabilities>;
}

export interface InstallationPatch {
  label?: string;
  displayName?: string;
  email?: string;
  mode?: InstallationMode;
  dailyBookLimit?: number;
  dailySecondaryLimit?: number;
  revoked?: boolean;
  developerModeEnabled?: boolean;
}

export interface ConfigPatch {
  customPricing?: ServerConfig['customPricing'];
  routing?: ServerConfig['routing'];
  capabilities?: Partial<AiCapabilities>;
  policy?: Partial<ServerConfig['policy']>;
  builtinSkills?: BuiltinSkillConfig[];
  verifiedReferences?: VerifiedReferenceEntry[];
  features?: Partial<ServerConfig['features']>;
}

export const adminApi = {
  session: () => request<SessionState>('/api/auth/session'),
  signIn: (email: string, password: string) =>
    post<{ ok: true; email: string }>('/api/auth/sign-in', { email, password }),
  signOut: () => post<{ ok: true }>('/api/auth/sign-out', {}),

  summary: () => request<AdminSummary>('/admin/summary'),
  config: () => request<AdminConfigResponse>('/admin/config'),
  usage: () => request<{ usage: UsageLogRecord[] }>('/admin/usage'),
  telemetry: () => request<{ events: StoredTelemetryEvent[] }>('/admin/telemetry'),
  feedback: () => request<{ feedback: FeedbackRecord[] }>('/admin/feedback'),
  exportJson: () => request<Record<string, unknown>>('/admin/export'),

  issueCode: (payload: {
    label: string;
    mode: InstallationMode;
    dailyBookLimit: number;
    dailySecondaryLimit: number;
  }) => post<IssuedCode>('/admin/codes', payload),
  updateCode: (codeId: string, patch: { label?: string; redemptionsPaused?: boolean; revoked?: boolean }) =>
    put<{ code: AdminCode }>(`/admin/codes/${encodeURIComponent(codeId)}`, patch),
  updateGroup: (groupId: string, patch: GroupPatch) =>
    put<{ group: ActivationGroupRecord }>(`/admin/groups/${encodeURIComponent(groupId)}`, patch),
  rotateCode: (groupId: string) =>
    post<IssuedCode>(`/admin/groups/${encodeURIComponent(groupId)}/rotate`, {}),
  updateInstallation: (installationId: string, patch: InstallationPatch) =>
    put<{ installation: AdminInstallation }>(
      `/admin/installations/${encodeURIComponent(installationId)}`,
      patch,
    ),
  saveConfig: (patch: ConfigPatch) => put<{ config: ServerConfig }>('/admin/config', patch),
  testRoute: (payload: { provider: AiProvider; model?: string; baseUrl?: string; region?: string }) =>
    post<RouteTestResult>('/admin/routing/test', payload),
};

export function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Unexpected error. Try again.';
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}