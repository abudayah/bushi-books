import { utcDateKey } from './crypto';
import { defaultServerConfig, normalizeServerConfig } from './defaults';
import type {
  ActivationCodeRecord,
  ActivationGroupRecord,
  AiGenerationRecord,
  DailyQuotaRecord,
  InstallationRecord,
  ServerConfig,
  StoredTelemetryEvent,
  FeedbackRecord,
  TeacherSkillLogRecord,
  UsageLogRecord,
} from './types';

export type ClaimGenerationOutcome =
  | { action: 'execute'; record: AiGenerationRecord }
  | { action: 'return_completed'; record: AiGenerationRecord }
  | { action: 'wait_in_flight'; record: AiGenerationRecord }
  | { action: 'conflict'; record: AiGenerationRecord };

export interface ReserveQuotaResult {
  allowed: boolean;
  used: number;
  limit: number;
  alreadyCounted: boolean;
}

export interface BushiStore {
  // Activation codes
  putActivationCode(code: ActivationCodeRecord): Promise<void>;
  getActivationCode(codeHash: string): Promise<ActivationCodeRecord | null>;
  listActivationCodes(): Promise<ActivationCodeRecord[]>;
  updateActivationCode(
    codeHash: string,
    patch: Partial<Pick<ActivationCodeRecord, 'label' | 'activationGroupId' | 'redemptionsPaused' | 'revoked' | 'redemptionCount' | 'lastRedeemedAt' | 'rotatedAt'>>,
  ): Promise<ActivationCodeRecord | null>;
  /** Legacy single-use redeem; kept so pre-unification codes never double-register. */
  markActivationCodeRedeemed(codeHash: string, installationId: string, redeemedAt: string): Promise<boolean>;
  /** Atomic per-window redemption counter used to throttle brute force and runaway sharing. */
  countRedemptionAttempt(codeHash: string, windowKey: string): Promise<number>;

  // Activation groups (entitlement owners)
  putActivationGroup(group: ActivationGroupRecord): Promise<void>;
  getActivationGroup(groupId: string): Promise<ActivationGroupRecord | null>;
  listActivationGroups(): Promise<ActivationGroupRecord[]>;
  updateActivationGroup(
    groupId: string,
    patch: Partial<Pick<ActivationGroupRecord, 'label' | 'revoked' | 'redemptionsPaused' | 'dailyBookLimit' | 'dailySecondaryLimit' | 'developerModeEnabled' | 'capabilities'>>,
  ): Promise<ActivationGroupRecord | null>;

  // Installations
  putInstallation(inst: InstallationRecord): Promise<void>;
  getInstallation(installationId: string): Promise<InstallationRecord | null>;
  findInstallationByTokenHash(tokenHash: string): Promise<InstallationRecord | null>;
  listInstallations(): Promise<InstallationRecord[]>;
  updateInstallation(
    installationId: string,
    patch: Partial<Pick<InstallationRecord, 'label' | 'displayName' | 'email' | 'mode' | 'activationGroupId' | 'dailyBookLimit' | 'dailySecondaryLimit' | 'revoked' | 'developerModeEnabled' | 'lastActiveAt' | 'appVersion' | 'os'>>,
  ): Promise<InstallationRecord | null>;

  // Quotas (UTC day). The owner is the activation group; legacy pilot rows are keyed by
  // installationId, which is exactly the group id a migrated installation receives.
  getDailyQuota(ownerId: string, utcDate?: string): Promise<DailyQuotaRecord>;
  reserveBookSlot(ownerId: string, bookId: string, limit: number, utcDate?: string): Promise<ReserveQuotaResult>;
  reserveSecondaryOp(ownerId: string, limit: number, utcDate?: string): Promise<ReserveQuotaResult>;

  // Server Config
  getServerConfig(): Promise<ServerConfig>;
  saveServerConfig(config: ServerConfig): Promise<ServerConfig>;

  // Durable generation idempotency / reconnect recovery
  claimGeneration(params: { installationId: string; idempotencyKey: string; activationGroupId: string; task: AiGenerationRecord['task']; bookId?: string; requestHash: string; nowIso: string; leaseExpiresAtIso: string; expiresAtIso: string }): Promise<ClaimGenerationOutcome>;
  getGeneration(installationId: string, idempotencyKey: string): Promise<AiGenerationRecord | null>;
  completeGeneration(params: { installationId: string; idempotencyKey: string; resultJson: Record<string, unknown>; updatedAtIso: string }): Promise<void>;
  failGeneration(params: { installationId: string; idempotencyKey: string; errorStatus: number; errorCode: string; errorMessage: string; updatedAtIso: string }): Promise<void>;
  deleteGeneration(installationId: string, idempotencyKey: string): Promise<void>;
  pruneExpiredGenerations(nowIso: string): Promise<number>;

  // Usage & Telemetry & Teacher Skill Logs
  putUsageLog(record: UsageLogRecord): Promise<void>;
  listUsageLogs(limit?: number): Promise<UsageLogRecord[]>;
  putTelemetryEvents(events: StoredTelemetryEvent[]): Promise<{ inserted: number; duplicates: number }>;
  listTelemetryEvents(limit?: number): Promise<StoredTelemetryEvent[]>;
  putFeedback(record: FeedbackRecord): Promise<void>;
  listFeedback(limit?: number): Promise<FeedbackRecord[]>;
  putTeacherSkillLog(record: TeacherSkillLogRecord): Promise<void>;
  listTeacherSkillLogs(limit?: number): Promise<TeacherSkillLogRecord[]>;
}

/**
 * Single-table DynamoDB implementation for AWS Lambda.
 * PK/SK conventions:
 * - CODE#<codeHash> / META
 * - INST#<installationId> / META
 * - TOKEN#<tokenHash> / INST  (pointer to installationId)
 * - QUOTA#<installationId> / DAY#<YYYY-MM-DD>
 * - CONFIG / CURRENT
 * - USAGE#<YYYY-MM-DD> / <createdAt>#<usageId>
 * - EVENT#<installationId> / <eventId>  (deduplicated via attribute_not_exists)
 * - SKILLLOG / <createdAt>#<logId>
 */

export class InMemoryBushiStore implements BushiStore {
  private codes = new Map<string, ActivationCodeRecord>();
  private groups = new Map<string, ActivationGroupRecord>();
  private redemptionAttempts = new Map<string, number>();
  private installations = new Map<string, InstallationRecord>();
  private tokenIndex = new Map<string, string>();
  private quotas = new Map<string, DailyQuotaRecord>();
  private config: ServerConfig;
  private usage: UsageLogRecord[] = [];
  private generations = new Map<string, AiGenerationRecord>();
  private events = new Map<string, StoredTelemetryEvent>();
  private skillLogs: TeacherSkillLogRecord[] = [];
  private feedback: FeedbackRecord[] = [];

  constructor(initialConfig?: ServerConfig) {
    this.config = normalizeServerConfig(initialConfig ?? defaultServerConfig());
  }

  async putActivationCode(code: ActivationCodeRecord): Promise<void> {
    this.codes.set(code.codeHash, { ...code });
  }

  async getActivationCode(codeHash: string): Promise<ActivationCodeRecord | null> {
    return this.codes.get(codeHash) ?? null;
  }

  async listActivationCodes(): Promise<ActivationCodeRecord[]> {
    return [...this.codes.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async markActivationCodeRedeemed(codeHash: string, installationId: string, redeemedAt: string): Promise<boolean> {
    const code = this.codes.get(codeHash);
    if (!code || code.redeemedAt || code.revoked) return false;
    code.redeemedAt = redeemedAt;
    code.installationId = installationId;
    return true;
  }

  async updateActivationCode(
    codeHash: string,
    patch: Partial<Pick<ActivationCodeRecord, 'label' | 'activationGroupId' | 'redemptionsPaused' | 'revoked' | 'redemptionCount' | 'lastRedeemedAt' | 'rotatedAt'>>,
  ): Promise<ActivationCodeRecord | null> {
    const current = this.codes.get(codeHash);
    if (!current) return null;
    const updated = { ...current, ...patch };
    this.codes.set(codeHash, updated);
    return updated;
  }

  async countRedemptionAttempt(codeHash: string, windowKey: string): Promise<number> {
    const key = `${codeHash}#${windowKey}`;
    const next = (this.redemptionAttempts.get(key) ?? 0) + 1;
    this.redemptionAttempts.set(key, next);
    return next;
  }

  async putActivationGroup(group: ActivationGroupRecord): Promise<void> {
    this.groups.set(group.activationGroupId, { ...group });
  }

  async getActivationGroup(groupId: string): Promise<ActivationGroupRecord | null> {
    return this.groups.get(groupId) ?? null;
  }

  async listActivationGroups(): Promise<ActivationGroupRecord[]> {
    return [...this.groups.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async updateActivationGroup(
    groupId: string,
    patch: Partial<Pick<ActivationGroupRecord, 'label' | 'revoked' | 'redemptionsPaused' | 'dailyBookLimit' | 'dailySecondaryLimit' | 'developerModeEnabled' | 'capabilities'>>,
  ): Promise<ActivationGroupRecord | null> {
    const current = this.groups.get(groupId);
    if (!current) return null;
    const updated = { ...current, ...patch, updatedAt: new Date().toISOString() };
    this.groups.set(groupId, updated);
    return updated;
  }

  async putInstallation(inst: InstallationRecord): Promise<void> {
    this.installations.set(inst.installationId, { ...inst });
    this.tokenIndex.set(inst.tokenHash, inst.installationId);
  }

  async getInstallation(installationId: string): Promise<InstallationRecord | null> {
    return this.installations.get(installationId) ?? null;
  }

  async findInstallationByTokenHash(tokenHash: string): Promise<InstallationRecord | null> {
    const id = this.tokenIndex.get(tokenHash);
    return id ? this.installations.get(id) ?? null : null;
  }

  async listInstallations(): Promise<InstallationRecord[]> {
    return [...this.installations.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async updateInstallation(
    installationId: string,
    patch: Partial<Pick<InstallationRecord, 'label' | 'displayName' | 'email' | 'mode' | 'activationGroupId' | 'dailyBookLimit' | 'dailySecondaryLimit' | 'revoked' | 'developerModeEnabled' | 'lastActiveAt' | 'appVersion' | 'os'>>,
  ): Promise<InstallationRecord | null> {
    const existing = this.installations.get(installationId);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    this.installations.set(installationId, updated);
    return updated;
  }

  async getDailyQuota(installationId: string, utcDate = utcDateKey()): Promise<DailyQuotaRecord> {
    const key = `${installationId}#${utcDate}`;
    return (
      this.quotas.get(key) ?? {
        installationId,
        utcDate,
        bookIds: [],
        secondaryOps: 0,
        updatedAt: new Date().toISOString(),
      }
    );
  }

  async reserveBookSlot(
    installationId: string,
    bookId: string,
    limit: number,
    utcDate = utcDateKey(),
  ): Promise<ReserveQuotaResult> {
    const key = `${installationId}#${utcDate}`;
    const quota = await this.getDailyQuota(installationId, utcDate);
    if (quota.bookIds.includes(bookId)) {
      return { allowed: true, used: quota.bookIds.length, limit, alreadyCounted: true };
    }
    if (quota.bookIds.length >= limit) {
      return { allowed: false, used: quota.bookIds.length, limit, alreadyCounted: false };
    }
    const next: DailyQuotaRecord = {
      ...quota,
      bookIds: [...quota.bookIds, bookId],
      updatedAt: new Date().toISOString(),
    };
    this.quotas.set(key, next);
    return { allowed: true, used: next.bookIds.length, limit, alreadyCounted: false };
  }

  async reserveSecondaryOp(
    installationId: string,
    limit: number,
    utcDate = utcDateKey(),
  ): Promise<ReserveQuotaResult> {
    const key = `${installationId}#${utcDate}`;
    const quota = await this.getDailyQuota(installationId, utcDate);
    if (quota.secondaryOps >= limit) {
      return { allowed: false, used: quota.secondaryOps, limit, alreadyCounted: false };
    }
    const next: DailyQuotaRecord = {
      ...quota,
      secondaryOps: quota.secondaryOps + 1,
      updatedAt: new Date().toISOString(),
    };
    this.quotas.set(key, next);
    return { allowed: true, used: next.secondaryOps, limit, alreadyCounted: false };
  }

  async getServerConfig(): Promise<ServerConfig> {
    return structuredClone(this.config);
  }

  async saveServerConfig(config: ServerConfig): Promise<ServerConfig> {
    this.config = structuredClone({ ...config, updatedAt: new Date().toISOString() });
    return structuredClone(this.config);
  }


  async claimGeneration(params: { installationId: string; idempotencyKey: string; activationGroupId: string; task: AiGenerationRecord['task']; bookId?: string; requestHash: string; nowIso: string; leaseExpiresAtIso: string; expiresAtIso: string }): Promise<ClaimGenerationOutcome> {
    const key = params.installationId + '#' + params.idempotencyKey;
    const current = this.generations.get(key);
    const expired = current && Date.parse(current.expiresAt) <= Date.parse(params.nowIso);
    if (!current || expired) {
      const record: AiGenerationRecord = {
        installationId: params.installationId, idempotencyKey: params.idempotencyKey,
        activationGroupId: params.activationGroupId, task: params.task,
        ...(params.bookId ? { bookId: params.bookId } : {}),
        requestHash: params.requestHash, status: 'running',
        leaseExpiresAt: params.leaseExpiresAtIso, expiresAt: params.expiresAtIso,
        createdAt: params.nowIso, updatedAt: params.nowIso,
      };
      this.generations.set(key, record);
      return { action: 'execute', record: structuredClone(record) };
    }
    if (current.requestHash !== params.requestHash) return { action: 'conflict', record: structuredClone(current) };
    if (current.status === 'completed') return { action: 'return_completed', record: structuredClone(current) };
    if (current.status === 'running' && Date.parse(current.leaseExpiresAt) > Date.parse(params.nowIso)) {
      return { action: 'wait_in_flight', record: structuredClone(current) };
    }
    const record: AiGenerationRecord = {
      ...current, activationGroupId: params.activationGroupId, task: params.task,
      ...(params.bookId ? { bookId: params.bookId } : {}),
      status: 'running', leaseExpiresAt: params.leaseExpiresAtIso, expiresAt: params.expiresAtIso,
      errorCode: undefined, errorMessage: undefined, errorStatus: undefined, resultJson: undefined,
      updatedAt: params.nowIso,
    };
    this.generations.set(key, record);
    return { action: 'execute', record: structuredClone(record) };
  }

  async getGeneration(installationId: string, idempotencyKey: string): Promise<AiGenerationRecord | null> {
    const record = this.generations.get(installationId + '#' + idempotencyKey);
    return record ? structuredClone(record) : null;
  }

  async completeGeneration(params: { installationId: string; idempotencyKey: string; resultJson: Record<string, unknown>; updatedAtIso: string }): Promise<void> {
    const key = params.installationId + '#' + params.idempotencyKey;
    const current = this.generations.get(key);
    if (!current) return;
    const next = { ...current, status: 'completed' as const, resultJson: structuredClone(params.resultJson), updatedAt: params.updatedAtIso };
    delete next.errorCode; delete next.errorMessage; delete next.errorStatus;
    this.generations.set(key, next);
  }

  async failGeneration(params: { installationId: string; idempotencyKey: string; errorStatus: number; errorCode: string; errorMessage: string; updatedAtIso: string }): Promise<void> {
    const key = params.installationId + '#' + params.idempotencyKey;
    const current = this.generations.get(key);
    if (!current) return;
    const next = { ...current, status: 'failed' as const, errorStatus: params.errorStatus, errorCode: params.errorCode, errorMessage: params.errorMessage, updatedAt: params.updatedAtIso };
    delete next.resultJson;
    this.generations.set(key, next);
  }

  async deleteGeneration(installationId: string, idempotencyKey: string): Promise<void> {
    this.generations.delete(installationId + '#' + idempotencyKey);
  }

  async pruneExpiredGenerations(nowIso: string): Promise<number> {
    let deleted = 0;
    for (const [key, record] of this.generations) {
      if (Date.parse(record.expiresAt) <= Date.parse(nowIso)) { this.generations.delete(key); deleted += 1; }
    }
    return deleted;
  }

  async putUsageLog(record: UsageLogRecord): Promise<void> {
    this.usage.unshift({ ...record });
  }

  async listUsageLogs(limit = 200): Promise<UsageLogRecord[]> {
    return this.usage.slice(0, limit);
  }

  async putTelemetryEvents(events: StoredTelemetryEvent[]): Promise<{ inserted: number; duplicates: number }> {
    let inserted = 0;
    let duplicates = 0;
    for (const ev of events) {
      const key = `${ev.installationId}#${ev.eventId}`;
      if (this.events.has(key)) {
        duplicates += 1;
      } else {
        this.events.set(key, { ...ev });
        inserted += 1;
      }
    }
    return { inserted, duplicates };
  }

  async listTelemetryEvents(limit = 200): Promise<StoredTelemetryEvent[]> {
    return [...this.events.values()]
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, limit);
  }

  async putFeedback(record: FeedbackRecord): Promise<void> {
    this.feedback.unshift({ ...record });
  }

  async listFeedback(limit = 100): Promise<FeedbackRecord[]> {
    return this.feedback.slice(0, limit);
  }

  async putTeacherSkillLog(record: TeacherSkillLogRecord): Promise<void> {
    this.skillLogs.unshift({ ...record });
  }

  async listTeacherSkillLogs(limit = 200): Promise<TeacherSkillLogRecord[]> {
    return this.skillLogs.slice(0, limit);
  }
}
