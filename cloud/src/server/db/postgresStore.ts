import { utcDateKey } from '../core/crypto';
import { defaultServerConfig, normalizeServerConfig } from '../core/defaults';
import type { BushiStore, ClaimGenerationOutcome, ReserveQuotaResult } from '../core/store';
import type {
  ActivationCodeRecord,
  ActivationGroupRecord,
  AiGenerationRecord,
  DailyQuotaRecord,
  FeedbackRecord,
  InstallationRecord,
  ServerConfig,
  StoredTelemetryEvent,
  TeacherSkillLogRecord,
  UsageLogRecord,
} from '../core/types';

export interface PgQueryResult<R = Record<string, unknown>> {
  rows: R[];
  rowCount: number | null;
}

export interface PgQueryable {
  query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<PgQueryResult<R>>;
}

export interface PgPoolClientLike extends PgQueryable {
  release(): void;
}

export interface PgPoolLike extends PgQueryable {
  connect(): Promise<PgPoolClientLike>;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toOptionalIso(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  return toIso(value);
}

function mapActivationCode(row: Record<string, unknown>): ActivationCodeRecord {
  const record: ActivationCodeRecord = {
    codeHash: String(row.code_hash),
    codePreview: String(row.code_preview),
    label: String(row.label),
    mode: row.mode as ActivationCodeRecord['mode'],
    dailyBookLimit: Number(row.daily_book_limit),
    redemptionsPaused: Boolean(row.redemptions_paused),
    redemptionCount: Number(row.redemption_count ?? 0),
    revoked: Boolean(row.revoked),
    createdAt: toIso(row.created_at),
  };
  if (row.activation_group_id != null) record.activationGroupId = String(row.activation_group_id);
  if (row.last_redeemed_at != null) record.lastRedeemedAt = toIso(row.last_redeemed_at);
  if (row.rotated_at != null) record.rotatedAt = toIso(row.rotated_at);
  if (row.redeemed_at != null) record.redeemedAt = toIso(row.redeemed_at);
  if (row.installation_id != null) record.installationId = String(row.installation_id);
  return record;
}

function mapActivationGroup(row: Record<string, unknown>): ActivationGroupRecord {
  const record: ActivationGroupRecord = {
    activationGroupId: String(row.activation_group_id),
    label: String(row.label),
    revoked: Boolean(row.revoked),
    redemptionsPaused: Boolean(row.redemptions_paused),
    dailyBookLimit: Number(row.daily_book_limit),
    dailySecondaryLimit: Number(row.daily_secondary_limit),
    developerModeEnabled: Boolean(row.developer_mode_enabled),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
  if (row.capabilities != null) {
    record.capabilities = row.capabilities as ActivationGroupRecord['capabilities'];
  }
  if (row.legacy != null) record.legacy = Boolean(row.legacy);
  return record;
}

function mapInstallation(row: Record<string, unknown>): InstallationRecord {
  const record: InstallationRecord = {
    installationId: String(row.installation_id),
    tokenHash: String(row.token_hash),
    label: String(row.label),
    mode: row.mode as InstallationRecord['mode'],
    dailyBookLimit: Number(row.daily_book_limit),
    dailySecondaryLimit: Number(row.daily_secondary_limit),
    revoked: Boolean(row.revoked),
    createdAt: toIso(row.created_at),
  };
  if (row.display_name != null) record.displayName = String(row.display_name);
  if (row.email != null) record.email = String(row.email);
  if (row.activation_group_id != null) record.activationGroupId = String(row.activation_group_id);
  if (row.developer_mode_enabled != null) record.developerModeEnabled = Boolean(row.developer_mode_enabled);
  if (row.app_version != null) record.appVersion = String(row.app_version);
  if (row.os != null) record.os = String(row.os);
  if (row.last_active_at != null) record.lastActiveAt = toIso(row.last_active_at);
  return record;
}

function mapAiGeneration(row: Record<string, unknown>): AiGenerationRecord {
  const record: AiGenerationRecord = {
    installationId: String(row.installation_id), idempotencyKey: String(row.idempotency_key),
    activationGroupId: String(row.activation_group_id), task: row.task as AiGenerationRecord['task'],
    requestHash: String(row.request_hash), status: row.status as AiGenerationRecord['status'],
    leaseExpiresAt: toIso(row.lease_expires_at), expiresAt: toIso(row.expires_at),
    createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
  };
  if (row.book_id != null) record.bookId = String(row.book_id);
  if (row.result_json != null) record.resultJson = (typeof row.result_json === 'string' ? JSON.parse(row.result_json) : row.result_json) as Record<string, unknown>;
  if (row.error_code != null) record.errorCode = String(row.error_code);
  if (row.error_message != null) record.errorMessage = String(row.error_message);
  if (row.error_status != null) record.errorStatus = Number(row.error_status);
  return record;
}

function mapUsageLog(row: Record<string, unknown>): UsageLogRecord {
  const record: UsageLogRecord = {
    usageId: String(row.usage_id),
    installationId: String(row.installation_id),
    utcDate: String(row.utc_date),
    task: row.task as UsageLogRecord['task'],
    model: String(row.model),
    status: row.status as UsageLogRecord['status'],
    durationMs: Number(row.duration_ms),
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    cachedTokens: Number(row.cached_tokens ?? 0),
    createdAt: toIso(row.created_at),
  };
  if (row.activation_group_id != null) record.activationGroupId = String(row.activation_group_id);
  if (row.book_id != null) record.bookId = String(row.book_id);
  if (row.provider != null) record.provider = row.provider as UsageLogRecord['provider'];
  if (row.image_count != null) record.imageCount = Number(row.image_count);
  if (row.ref_image_count != null && Number(row.ref_image_count) > 0) record.refImageCount = Number(row.ref_image_count);
  if (row.cache_write_tokens != null && Number(row.cache_write_tokens) > 0) record.cacheWriteTokens = Number(row.cache_write_tokens);
  if (row.audio_tokens != null && Number(row.audio_tokens) > 0) record.audioTokens = Number(row.audio_tokens);
  if (row.audio_seconds != null) record.audioSeconds = Number(row.audio_seconds);
  if (row.char_count != null) record.charCount = Number(row.char_count);
  if (row.estimated_cost_usd != null) record.estimatedCostUsd = Number(row.estimated_cost_usd);
  if (row.cost_source === 'provider_reported' || row.cost_source === 'estimated') {
    record.costSource = row.cost_source;
  }
  if (row.provider_request_id != null) record.providerRequestId = String(row.provider_request_id);
  if (row.thoughts_tokens != null) record.thoughtsTokens = Number(row.thoughts_tokens);
  if (row.finish_reason != null) record.finishReason = String(row.finish_reason);
  if (row.route_attempts != null) record.routeAttempts = row.route_attempts as UsageLogRecord['routeAttempts'];
  if (row.error_code != null) record.errorCode = String(row.error_code);
  if (row.error_message != null) record.errorMessage = String(row.error_message);
  return record;
}

function mapTelemetryEvent(row: Record<string, unknown>): StoredTelemetryEvent {
  const record: StoredTelemetryEvent = {
    installationId: String(row.installation_id),
    eventId: String(row.event_id),
    activationGroupId: String(row.activation_group_id),
    type: String(row.type),
    timestamp: toIso(row.timestamp),
    receivedAt: toIso(row.received_at),
  };
  if (row.app_version != null) record.appVersion = String(row.app_version);
  if (row.os != null) record.os = String(row.os);
  if (row.payload != null) record.payload = row.payload as Record<string, unknown>;
  return record;
}

function mapFeedback(row: Record<string, unknown>): FeedbackRecord {
  const record: FeedbackRecord = {
    feedbackId: String(row.feedback_id),
    installationId: String(row.installation_id),
    type: row.type as FeedbackRecord['type'],
    message: String(row.message),
    screen: String(row.screen),
    language: row.language as FeedbackRecord['language'],
    createdAt: toIso(row.created_at),
  };
  if (row.book_id != null) record.bookId = String(row.book_id);
  if (row.book_title != null) record.bookTitle = String(row.book_title);
  if (row.app_version != null) record.appVersion = String(row.app_version);
  if (row.os != null) record.os = String(row.os);
  if (row.theme != null) record.theme = String(row.theme);
  if (row.color_mode != null) record.colorMode = String(row.color_mode);
  if (row.screenshot != null) record.screenshot = String(row.screenshot);
  if (row.rating != null) record.rating = row.rating as FeedbackRecord['rating'];
  if (row.tags != null) record.tags = Array.isArray(row.tags) ? row.tags.map(String) as FeedbackRecord['tags'] : [];
  if (row.page_index != null) record.pageIndex = Number(row.page_index);
  return record;
}

function mapTeacherSkillLog(row: Record<string, unknown>): TeacherSkillLogRecord {
  const record: TeacherSkillLogRecord = {
    logId: String(row.log_id),
    installationId: String(row.installation_id),
    installationLabel: String(row.installation_label),
    mode: row.mode as TeacherSkillLogRecord['mode'],
    action: row.action as TeacherSkillLogRecord['action'],
    rawText: String(row.raw_text),
    createdAt: toIso(row.created_at),
  };
  if (row.skill_id != null) record.skillId = String(row.skill_id);
  if (row.compiled != null) record.compiled = row.compiled as TeacherSkillLogRecord['compiled'];
  return record;
}

export class PostgresBushiStore implements BushiStore {
  constructor(private readonly pool: PgPoolLike) {}

  async putActivationCode(code: ActivationCodeRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.activation_codes (
        code_hash, code_preview, label, mode, daily_book_limit,
        activation_group_id, redemptions_paused, redemption_count,
        last_redeemed_at, rotated_at, redeemed_at, installation_id, revoked, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (code_hash) DO UPDATE SET
        code_preview = EXCLUDED.code_preview,
        label = EXCLUDED.label,
        mode = EXCLUDED.mode,
        daily_book_limit = EXCLUDED.daily_book_limit,
        activation_group_id = EXCLUDED.activation_group_id,
        redemptions_paused = EXCLUDED.redemptions_paused,
        redemption_count = EXCLUDED.redemption_count,
        last_redeemed_at = EXCLUDED.last_redeemed_at,
        rotated_at = EXCLUDED.rotated_at,
        redeemed_at = EXCLUDED.redeemed_at,
        installation_id = EXCLUDED.installation_id,
        revoked = EXCLUDED.revoked`,
      [
        code.codeHash,
        code.codePreview,
        code.label,
        code.mode,
        code.dailyBookLimit,
        code.activationGroupId ?? null,
        code.redemptionsPaused ?? false,
        code.redemptionCount ?? 0,
        code.lastRedeemedAt ?? null,
        code.rotatedAt ?? null,
        code.redeemedAt ?? null,
        code.installationId ?? null,
        code.revoked ?? false,
        code.createdAt,
      ],
    );
  }

  async getActivationCode(codeHash: string): Promise<ActivationCodeRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM public.activation_codes WHERE code_hash = $1',
      [codeHash],
    );
    return res.rows[0] ? mapActivationCode(res.rows[0]) : null;
  }

  async listActivationCodes(): Promise<ActivationCodeRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM public.activation_codes ORDER BY created_at DESC',
    );
    return res.rows.map(mapActivationCode);
  }

  async updateActivationCode(
    codeHash: string,
    patch: Partial<
      Pick<
        ActivationCodeRecord,
        | 'label'
        | 'activationGroupId'
        | 'redemptionsPaused'
        | 'revoked'
        | 'redemptionCount'
        | 'lastRedeemedAt'
        | 'rotatedAt'
      >
    >,
  ): Promise<ActivationCodeRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [codeHash];
    const push = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };
    if (patch.label !== undefined) push('label', patch.label);
    if (patch.activationGroupId !== undefined) push('activation_group_id', patch.activationGroupId);
    if (patch.redemptionsPaused !== undefined) push('redemptions_paused', patch.redemptionsPaused);
    if (patch.revoked !== undefined) push('revoked', patch.revoked);
    if (patch.redemptionCount !== undefined) push('redemption_count', patch.redemptionCount);
    if (patch.lastRedeemedAt !== undefined) push('last_redeemed_at', patch.lastRedeemedAt);
    if (patch.rotatedAt !== undefined) push('rotated_at', patch.rotatedAt);

    if (sets.length === 0) return this.getActivationCode(codeHash);

    const res = await this.pool.query(
      `UPDATE public.activation_codes SET ${sets.join(', ')} WHERE code_hash = $1 RETURNING *`,
      values,
    );
    return res.rows[0] ? mapActivationCode(res.rows[0]) : null;
  }

  async markActivationCodeRedeemed(
    codeHash: string,
    installationId: string,
    redeemedAt: string,
  ): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE public.activation_codes
       SET redeemed_at = $2, installation_id = $3
       WHERE code_hash = $1 AND redeemed_at IS NULL AND revoked = FALSE
       RETURNING code_hash`,
      [codeHash, redeemedAt, installationId],
    );
    return (res.rowCount ?? res.rows.length) > 0;
  }

  async countRedemptionAttempt(codeHash: string, windowKey: string): Promise<number> {
    const res = await this.pool.query<{ attempt_count: number }>(
      `INSERT INTO public.redemption_attempts (code_hash, window_key, attempt_count)
       VALUES ($1, $2, 1)
       ON CONFLICT (code_hash, window_key)
       DO UPDATE SET attempt_count = public.redemption_attempts.attempt_count + 1
       RETURNING attempt_count`,
      [codeHash, windowKey],
    );
    return Number(res.rows[0]?.attempt_count ?? 1);
  }

  async putActivationGroup(group: ActivationGroupRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.activation_groups (
        activation_group_id, label, revoked, redemptions_paused,
        daily_book_limit, daily_secondary_limit, developer_mode_enabled,
        capabilities, legacy, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (activation_group_id) DO UPDATE SET
        label = EXCLUDED.label,
        revoked = EXCLUDED.revoked,
        redemptions_paused = EXCLUDED.redemptions_paused,
        daily_book_limit = EXCLUDED.daily_book_limit,
        daily_secondary_limit = EXCLUDED.daily_secondary_limit,
        developer_mode_enabled = EXCLUDED.developer_mode_enabled,
        capabilities = EXCLUDED.capabilities,
        legacy = EXCLUDED.legacy,
        updated_at = EXCLUDED.updated_at`,
      [
        group.activationGroupId,
        group.label,
        group.revoked,
        group.redemptionsPaused,
        group.dailyBookLimit,
        group.dailySecondaryLimit,
        group.developerModeEnabled,
        group.capabilities ? JSON.stringify(group.capabilities) : null,
        group.legacy ?? false,
        group.createdAt,
        group.updatedAt,
      ],
    );
  }

  async getActivationGroup(groupId: string): Promise<ActivationGroupRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM public.activation_groups WHERE activation_group_id = $1',
      [groupId],
    );
    return res.rows[0] ? mapActivationGroup(res.rows[0]) : null;
  }

  async listActivationGroups(): Promise<ActivationGroupRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM public.activation_groups ORDER BY created_at DESC',
    );
    return res.rows.map(mapActivationGroup);
  }

  async updateActivationGroup(
    groupId: string,
    patch: Partial<
      Pick<
        ActivationGroupRecord,
        | 'label'
        | 'revoked'
        | 'redemptionsPaused'
        | 'dailyBookLimit'
        | 'dailySecondaryLimit'
        | 'developerModeEnabled'
        | 'capabilities'
      >
    >,
  ): Promise<ActivationGroupRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [groupId];
    const push = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };
    if (patch.label !== undefined) push('label', patch.label);
    if (patch.revoked !== undefined) push('revoked', patch.revoked);
    if (patch.redemptionsPaused !== undefined) push('redemptions_paused', patch.redemptionsPaused);
    if (patch.dailyBookLimit !== undefined) push('daily_book_limit', patch.dailyBookLimit);
    if (patch.dailySecondaryLimit !== undefined) push('daily_secondary_limit', patch.dailySecondaryLimit);
    if (patch.developerModeEnabled !== undefined) push('developer_mode_enabled', patch.developerModeEnabled);
    if (patch.capabilities !== undefined) {
      push('capabilities', patch.capabilities ? JSON.stringify(patch.capabilities) : null);
    }
    push('updated_at', new Date().toISOString());

    const res = await this.pool.query(
      `UPDATE public.activation_groups SET ${sets.join(', ')} WHERE activation_group_id = $1 RETURNING *`,
      values,
    );
    return res.rows[0] ? mapActivationGroup(res.rows[0]) : null;
  }

  async putInstallation(inst: InstallationRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.installations (
        installation_id, token_hash, label, display_name, email, mode,
        activation_group_id, daily_book_limit, daily_secondary_limit,
        revoked, developer_mode_enabled, app_version, os, created_at, last_active_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      ON CONFLICT (installation_id) DO UPDATE SET
        token_hash = EXCLUDED.token_hash,
        label = EXCLUDED.label,
        display_name = EXCLUDED.display_name,
        email = EXCLUDED.email,
        mode = EXCLUDED.mode,
        activation_group_id = EXCLUDED.activation_group_id,
        daily_book_limit = EXCLUDED.daily_book_limit,
        daily_secondary_limit = EXCLUDED.daily_secondary_limit,
        revoked = EXCLUDED.revoked,
        developer_mode_enabled = EXCLUDED.developer_mode_enabled,
        app_version = EXCLUDED.app_version,
        os = EXCLUDED.os,
        last_active_at = EXCLUDED.last_active_at`,
      [
        inst.installationId,
        inst.tokenHash,
        inst.label,
        inst.displayName ?? null,
        inst.email ?? null,
        inst.mode,
        inst.activationGroupId ?? null,
        inst.dailyBookLimit,
        inst.dailySecondaryLimit,
        inst.revoked,
        inst.developerModeEnabled ?? null,
        inst.appVersion ?? null,
        inst.os ?? null,
        inst.createdAt,
        inst.lastActiveAt ?? null,
      ],
    );
  }

  async getInstallation(installationId: string): Promise<InstallationRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM public.installations WHERE installation_id = $1',
      [installationId],
    );
    return res.rows[0] ? mapInstallation(res.rows[0]) : null;
  }

  async findInstallationByTokenHash(tokenHash: string): Promise<InstallationRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM public.installations WHERE token_hash = $1',
      [tokenHash],
    );
    return res.rows[0] ? mapInstallation(res.rows[0]) : null;
  }

  async listInstallations(): Promise<InstallationRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM public.installations ORDER BY created_at DESC',
    );
    return res.rows.map(mapInstallation);
  }

  async updateInstallation(
    installationId: string,
    patch: Partial<
      Pick<
        InstallationRecord,
        | 'label'
        | 'displayName'
        | 'email'
        | 'mode'
        | 'activationGroupId'
        | 'dailyBookLimit'
        | 'dailySecondaryLimit'
        | 'revoked'
        | 'developerModeEnabled'
        | 'lastActiveAt'
        | 'appVersion'
        | 'os'
      >
    >,
  ): Promise<InstallationRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [installationId];
    const push = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };
    if (patch.label !== undefined) push('label', patch.label);
    if (patch.displayName !== undefined) push('display_name', patch.displayName);
    if (patch.email !== undefined) push('email', patch.email);
    if (patch.mode !== undefined) push('mode', patch.mode);
    if (patch.activationGroupId !== undefined) push('activation_group_id', patch.activationGroupId);
    if (patch.dailyBookLimit !== undefined) push('daily_book_limit', patch.dailyBookLimit);
    if (patch.dailySecondaryLimit !== undefined) push('daily_secondary_limit', patch.dailySecondaryLimit);
    if (patch.revoked !== undefined) push('revoked', patch.revoked);
    if (patch.developerModeEnabled !== undefined) push('developer_mode_enabled', patch.developerModeEnabled);
    if (patch.lastActiveAt !== undefined) push('last_active_at', patch.lastActiveAt);
    if (patch.appVersion !== undefined) push('app_version', patch.appVersion);
    if (patch.os !== undefined) push('os', patch.os);

    if (sets.length === 0) return this.getInstallation(installationId);

    const res = await this.pool.query(
      `UPDATE public.installations SET ${sets.join(', ')} WHERE installation_id = $1 RETURNING *`,
      values,
    );
    return res.rows[0] ? mapInstallation(res.rows[0]) : null;
  }

  async getDailyQuota(ownerId: string, utcDate = utcDateKey()): Promise<DailyQuotaRecord> {
    const res = await this.pool.query<{
      owner_id: string;
      utc_date: string;
      book_ids: string[];
      secondary_ops: number;
      updated_at: unknown;
    }>(
      'SELECT * FROM public.daily_quotas WHERE owner_id = $1 AND utc_date = $2',
      [ownerId, utcDate],
    );
    const row = res.rows[0];
    if (!row) {
      return {
        installationId: ownerId,
        utcDate,
        bookIds: [],
        secondaryOps: 0,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      installationId: row.owner_id,
      utcDate: row.utc_date,
      bookIds: Array.isArray(row.book_ids) ? row.book_ids : [],
      secondaryOps: Number(row.secondary_ops ?? 0),
      updatedAt: toIso(row.updated_at),
    };
  }

  async reserveBookSlot(
    ownerId: string,
    bookId: string,
    limit: number,
    utcDate = utcDateKey(),
  ): Promise<ReserveQuotaResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const now = new Date().toISOString();
      await client.query(
        `INSERT INTO public.daily_quotas (owner_id, utc_date, book_ids, secondary_ops, updated_at)
         VALUES ($1, $2, '{}', 0, $3)
         ON CONFLICT (owner_id, utc_date) DO NOTHING`,
        [ownerId, utcDate, now],
      );
      const locked = await client.query<{ book_ids: string[] }>(
        'SELECT book_ids FROM public.daily_quotas WHERE owner_id = $1 AND utc_date = $2 FOR UPDATE',
        [ownerId, utcDate],
      );
      const bookIds = Array.isArray(locked.rows[0]?.book_ids) ? locked.rows[0].book_ids : [];
      if (bookIds.includes(bookId)) {
        await client.query('COMMIT');
        return { allowed: true, used: bookIds.length, limit, alreadyCounted: true };
      }
      if (bookIds.length >= limit) {
        await client.query('COMMIT');
        return { allowed: false, used: bookIds.length, limit, alreadyCounted: false };
      }
      const updated = await client.query<{ book_ids: string[] }>(
        `UPDATE public.daily_quotas
         SET book_ids = array_append(book_ids, $3), updated_at = $4
         WHERE owner_id = $1 AND utc_date = $2
         RETURNING book_ids`,
        [ownerId, utcDate, bookId, now],
      );
      await client.query('COMMIT');
      const nextCount = updated.rows[0]?.book_ids?.length ?? bookIds.length + 1;
      return { allowed: true, used: nextCount, limit, alreadyCounted: false };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async reserveSecondaryOp(
    ownerId: string,
    limit: number,
    utcDate = utcDateKey(),
  ): Promise<ReserveQuotaResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const now = new Date().toISOString();
      await client.query(
        `INSERT INTO public.daily_quotas (owner_id, utc_date, book_ids, secondary_ops, updated_at)
         VALUES ($1, $2, '{}', 0, $3)
         ON CONFLICT (owner_id, utc_date) DO NOTHING`,
        [ownerId, utcDate, now],
      );
      const locked = await client.query<{ secondary_ops: number }>(
        'SELECT secondary_ops FROM public.daily_quotas WHERE owner_id = $1 AND utc_date = $2 FOR UPDATE',
        [ownerId, utcDate],
      );
      const current = Number(locked.rows[0]?.secondary_ops ?? 0);
      if (current >= limit) {
        await client.query('COMMIT');
        return { allowed: false, used: current, limit, alreadyCounted: false };
      }
      const updated = await client.query<{ secondary_ops: number }>(
        `UPDATE public.daily_quotas
         SET secondary_ops = secondary_ops + 1, updated_at = $3
         WHERE owner_id = $1 AND utc_date = $2
         RETURNING secondary_ops`,
        [ownerId, utcDate, now],
      );
      await client.query('COMMIT');
      const nextCount = Number(updated.rows[0]?.secondary_ops ?? current + 1);
      return { allowed: true, used: nextCount, limit, alreadyCounted: false };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async getServerConfig(): Promise<ServerConfig> {
    const res = await this.pool.query<{ config_json: ServerConfig }>(
      'SELECT config_json FROM public.server_configs WHERE id = 1',
    );
    if (!res.rows[0]?.config_json) {
      return normalizeServerConfig(defaultServerConfig());
    }
    return normalizeServerConfig(res.rows[0].config_json);
  }

  async saveServerConfig(config: ServerConfig): Promise<ServerConfig> {
    const next = normalizeServerConfig({
      ...config,
      updatedAt: new Date().toISOString(),
    });
    await this.pool.query(
      `INSERT INTO public.server_configs (id, version, config_json, updated_at)
       VALUES (1, $1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET
         version = EXCLUDED.version,
         config_json = EXCLUDED.config_json,
         updated_at = EXCLUDED.updated_at`,
      [next.version, JSON.stringify(next), next.updatedAt],
    );
    return next;
  }

  async claimGeneration(params: {
    installationId: string; idempotencyKey: string; activationGroupId: string;
    task: AiGenerationRecord['task']; bookId?: string; requestHash: string;
    nowIso: string; leaseExpiresAtIso: string; expiresAtIso: string;
  }): Promise<ClaimGenerationOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Transaction-scoped advisory lock closes the missing-row race.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))", [params.installationId, params.idempotencyKey]);
      const selected = await client.query('SELECT * FROM public.ai_generations WHERE installation_id = $1 AND idempotency_key = $2 FOR UPDATE', [params.installationId, params.idempotencyKey]);
      const row = selected.rows[0];
      const expired = row && Date.parse(toIso(row.expires_at)) <= Date.parse(params.nowIso);
      if (!row || expired) {
        const inserted = await client.query(
          "INSERT INTO public.ai_generations (installation_id,idempotency_key,activation_group_id,task,book_id,request_hash,status,lease_expires_at,expires_at,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,'running',$7,$8,$9,$9) ON CONFLICT (installation_id,idempotency_key) DO UPDATE SET activation_group_id=EXCLUDED.activation_group_id,task=EXCLUDED.task,book_id=EXCLUDED.book_id,request_hash=EXCLUDED.request_hash,status='running',result_json=NULL,error_code=NULL,error_message=NULL,error_status=NULL,lease_expires_at=EXCLUDED.lease_expires_at,expires_at=EXCLUDED.expires_at,created_at=EXCLUDED.created_at,updated_at=EXCLUDED.updated_at RETURNING *",
          [params.installationId, params.idempotencyKey, params.activationGroupId, params.task, params.bookId ?? null, params.requestHash, params.leaseExpiresAtIso, params.expiresAtIso, params.nowIso],
        );
        await client.query('COMMIT');
        return { action: 'execute', record: mapAiGeneration(inserted.rows[0]) };
      }
      const record = mapAiGeneration(row);
      if (record.requestHash !== params.requestHash) { await client.query('COMMIT'); return { action: 'conflict', record }; }
      if (record.status === 'completed') { await client.query('COMMIT'); return { action: 'return_completed', record }; }
      if (record.status === 'running' && Date.parse(record.leaseExpiresAt) > Date.parse(params.nowIso)) { await client.query('COMMIT'); return { action: 'wait_in_flight', record }; }
      const reclaimed = await client.query("UPDATE public.ai_generations SET status='running',lease_expires_at=$3,expires_at=$4,error_code=NULL,error_message=NULL,error_status=NULL,result_json=NULL,updated_at=$5 WHERE installation_id=$1 AND idempotency_key=$2 RETURNING *", [params.installationId, params.idempotencyKey, params.leaseExpiresAtIso, params.expiresAtIso, params.nowIso]);
      await client.query('COMMIT');
      return { action: 'execute', record: mapAiGeneration(reclaimed.rows[0]) };
    } catch (error) { await client.query('ROLLBACK').catch(() => undefined); throw error; }
    finally { client.release(); } // Never hold a database connection during the model HTTP call.
  }

  async getGeneration(installationId: string, idempotencyKey: string): Promise<AiGenerationRecord | null> {
    const res = await this.pool.query('SELECT * FROM public.ai_generations WHERE installation_id=$1 AND idempotency_key=$2', [installationId, idempotencyKey]);
    return res.rows[0] ? mapAiGeneration(res.rows[0]) : null;
  }

  async completeGeneration(params: { installationId: string; idempotencyKey: string; resultJson: Record<string, unknown>; updatedAtIso: string }): Promise<void> {
    await this.pool.query("UPDATE public.ai_generations SET status='completed',result_json=$3::jsonb,error_code=NULL,error_message=NULL,error_status=NULL,updated_at=$4 WHERE installation_id=$1 AND idempotency_key=$2", [params.installationId, params.idempotencyKey, JSON.stringify(params.resultJson), params.updatedAtIso]);
  }

  async failGeneration(params: { installationId: string; idempotencyKey: string; errorStatus: number; errorCode: string; errorMessage: string; updatedAtIso: string }): Promise<void> {
    await this.pool.query("UPDATE public.ai_generations SET status='failed',result_json=NULL,error_status=$3,error_code=$4,error_message=$5,updated_at=$6 WHERE installation_id=$1 AND idempotency_key=$2", [params.installationId, params.idempotencyKey, params.errorStatus, params.errorCode, params.errorMessage, params.updatedAtIso]);
  }

  async deleteGeneration(installationId: string, idempotencyKey: string): Promise<void> {
    await this.pool.query('DELETE FROM public.ai_generations WHERE installation_id=$1 AND idempotency_key=$2', [installationId, idempotencyKey]);
  }

  async pruneExpiredGenerations(nowIso: string): Promise<number> {
    const res = await this.pool.query('DELETE FROM public.ai_generations WHERE expires_at <= $1', [nowIso]);
    return res.rowCount ?? 0;
  }
  async putUsageLog(record: UsageLogRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.usage_logs (
        usage_id, installation_id, activation_group_id, utc_date, task, book_id, provider, model, status,
        duration_ms, input_tokens, output_tokens, cached_tokens, cache_write_tokens, image_count, ref_image_count,
        audio_tokens, audio_seconds, char_count, estimated_cost_usd, cost_source, provider_request_id,
        route_attempts, thoughts_tokens, finish_reason, error_code, error_message, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
      ON CONFLICT (usage_id) DO NOTHING`,
      [
        record.usageId,
        record.installationId,
        record.activationGroupId ?? null,
        record.utcDate,
        record.task,
        record.bookId ?? null,
        record.provider ?? null,
        record.model,
        record.status,
        record.durationMs,
        record.inputTokens,
        record.outputTokens,
        record.cachedTokens,
        record.cacheWriteTokens ?? 0,
        record.imageCount ?? 0,
        record.refImageCount ?? 0,
        record.audioTokens ?? 0,
        record.audioSeconds ?? 0,
        record.charCount ?? 0,
        record.estimatedCostUsd ?? 0,
        record.costSource ?? 'estimated',
        record.providerRequestId ?? null,
        record.routeAttempts ? JSON.stringify(record.routeAttempts) : null,
        record.thoughtsTokens ?? 0,
        record.finishReason ?? null,
        record.errorCode ?? null,
        record.errorMessage ?? null,
        record.createdAt,
      ],
    );
  }

  async listUsageLogs(limit = 200): Promise<UsageLogRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM public.usage_logs ORDER BY created_at DESC LIMIT $1',
      [limit],
    );
    return res.rows.map(mapUsageLog);
  }

  async putTelemetryEvents(
    events: StoredTelemetryEvent[],
  ): Promise<{ inserted: number; duplicates: number }> {
    let inserted = 0;
    let duplicates = 0;
    for (const ev of events) {
      const res = await this.pool.query<{ event_id: string }>(
        `INSERT INTO public.telemetry_events (
          installation_id, event_id, activation_group_id, type,
          timestamp, app_version, os, payload, received_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (installation_id, event_id) DO NOTHING
        RETURNING event_id`,
        [
          ev.installationId,
          ev.eventId,
          ev.activationGroupId,
          ev.type,
          ev.timestamp,
          ev.appVersion ?? null,
          ev.os ?? null,
          ev.payload ? JSON.stringify(ev.payload) : null,
          ev.receivedAt,
        ],
      );
      if ((res.rowCount ?? res.rows.length) > 0) {
        inserted += 1;
      } else {
        duplicates += 1;
      }
    }
    return { inserted, duplicates };
  }

  async listTelemetryEvents(limit = 200): Promise<StoredTelemetryEvent[]> {
    const res = await this.pool.query(
      'SELECT * FROM public.telemetry_events ORDER BY received_at DESC LIMIT $1',
      [limit],
    );
    return res.rows.map(mapTelemetryEvent);
  }

  async putFeedback(record: FeedbackRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.feedback_records (
        feedback_id, installation_id, type, message, screen,
        book_id, book_title, language, app_version, os,
        theme, color_mode, screenshot, created_at, rating, tags, page_index
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      ON CONFLICT (feedback_id) DO NOTHING`,
      [
        record.feedbackId,
        record.installationId,
        record.type,
        record.message,
        record.screen,
        record.bookId ?? null,
        record.bookTitle ?? null,
        record.language,
        record.appVersion ?? null,
        record.os ?? null,
        record.theme ?? null,
        record.colorMode ?? null,
        record.screenshot ?? null,
        record.createdAt,
        record.rating ?? null,
        record.tags ?? null,
        record.pageIndex ?? null,
      ],
    );
  }

  async listFeedback(limit = 100): Promise<FeedbackRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM public.feedback_records ORDER BY created_at DESC LIMIT $1',
      [limit],
    );
    return res.rows.map(mapFeedback);
  }

  async putTeacherSkillLog(record: TeacherSkillLogRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.teacher_skill_logs (
        log_id, installation_id, installation_label, mode,
        action, skill_id, raw_text, compiled, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (log_id) DO NOTHING`,
      [
        record.logId,
        record.installationId,
        record.installationLabel,
        record.mode,
        record.action,
        record.skillId ?? null,
        record.rawText,
        record.compiled ? JSON.stringify(record.compiled) : null,
        record.createdAt,
      ],
    );
  }

  async listTeacherSkillLogs(limit = 200): Promise<TeacherSkillLogRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM public.teacher_skill_logs ORDER BY created_at DESC LIMIT $1',
      [limit],
    );
    return res.rows.map(mapTeacherSkillLog);
  }
}

export { toOptionalIso };
