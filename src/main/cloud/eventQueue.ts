import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from './configCache';

export const MAX_QUEUED_EVENTS = 500;
export const MAX_EVENTS_PER_BATCH = 200;

export interface CloudEventInput {
  eventId?: string;
  type: string;
  timestamp?: string;
  installationId?: string;
  activationGroupId?: string;
  appVersion?: string;
  os?: string;
  payload?: Record<string, unknown>;
}

export interface CloudEvent {
  eventId: string;
  type: string;
  timestamp: string;
  installationId?: string;
  activationGroupId?: string;
  appVersion?: string;
  os?: string;
  payload?: Record<string, unknown>;
}

export interface FlushResult {
  sent: number;
  remaining: number;
  deferred: boolean;
  failed: boolean;
}

export interface EventQueueOptions {
  userDataDir: string;
  /** Resolves on success; any rejection keeps the batch queued and starts backoff. */
  sender: (events: CloudEvent[]) => Promise<void>;
  now?: () => Date;
  randomId?: () => string;
  maxEvents?: number;
  batchSize?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  autoFlush?: boolean;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]'],
  [/bb_inst_[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]'],
  [/BUSHI-[A-Za-z0-9-]+/g, '[REDACTED_CODE]'],
  [/Bearer\s+[A-Za-z0-9._~+/-]+/gi, 'Bearer [REDACTED]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]'],
  [/\/(?:Users|home)\/[^\s"'<>]+/g, '[REDACTED_PATH]'],
  [/[A-Za-z]:\\[^\s"'<>]+/g, '[REDACTED_PATH]'],
];

const MAX_STRING_LENGTH = 240;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_OBJECT_KEYS = 24;

/** Payload keys that could carry full story text, prompts, or media blobs — never persisted or sent. */
const BLOCKED_PAYLOAD_KEYS = new Set([
  'text',
  'story',
  'storytext',
  'content',
  'messages',
  'prompt',
  'negativeprompt',
  'rawtext',
  'audio',
  'audiodata',
  'audiobase64',
  'voiceblob',
  'blob',
  'base64',
  'imagedata',
  'imagebase64',
  'dataurl',
  'transcript',
  'transcription',
  'recording',
  'childname',
  'studentname',
  'profilename',
  'profile',
  'profiles',
  'age',
  'dob',
  'birthdate',
  'pdf',
  'bookfile',
  'illustration',
  'illustrations',
  'instruction',
  'displayname',
  'readername',
  'child_name',
  'story_text',
]);

export function redactString(value: string): string {
  let out = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out.length > MAX_STRING_LENGTH ? `${out.slice(0, MAX_STRING_LENGTH)}…[truncated]` : out;
}

function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean' || value === null) return value;
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => redactValue(item, depth + 1) ?? null);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (count >= MAX_OBJECT_KEYS) break;
      if (BLOCKED_PAYLOAD_KEYS.has(key.toLowerCase())) continue;
      const redacted = redactValue(item, depth + 1);
      if (redacted === undefined) continue;
      out[key] = redacted;
      count += 1;
    }
    return out;
  }
  return undefined;
}

export function redactPayload(payload: unknown): Record<string, unknown> | undefined {
  const redacted = redactValue(payload, 0);
  return redacted && typeof redacted === 'object' && !Array.isArray(redacted)
    ? (redacted as Record<string, unknown>)
    : undefined;
}

interface PersistedQueue {
  events: CloudEvent[];
  failures: number;
  nextAttemptAt: number;
}

export class CloudEventQueue {
  private readonly now: () => Date;
  private readonly randomId: () => string;
  private readonly maxEvents: number;
  private readonly batchSize: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly autoFlush: boolean;
  private events: CloudEvent[] = [];
  private ids = new Set<string>();
  private failures = 0;
  private nextAttemptAt = 0;
  private loaded = false;
  private flushing: Promise<FlushResult> | null = null;

  constructor(private readonly options: EventQueueOptions) {
    this.now = options.now ?? (() => new Date());
    this.randomId = options.randomId ?? randomUUID;
    this.maxEvents = options.maxEvents ?? MAX_QUEUED_EVENTS;
    this.batchSize = Math.min(options.batchSize ?? MAX_EVENTS_PER_BATCH, MAX_EVENTS_PER_BATCH);
    this.baseDelayMs = options.baseDelayMs ?? 5000;
    this.maxDelayMs = options.maxDelayMs ?? 300000;
    this.autoFlush = options.autoFlush ?? true;
  }

  get file(): string {
    return join(this.options.userDataDir, 'event-queue.json');
  }

  get size(): number {
    this.ensureLoaded();
    return this.events.length;
  }

  enqueue(input: CloudEventInput): CloudEvent | null {
    this.ensureLoaded();
    const event = this.normalize(input);
    if (this.ids.has(event.eventId)) return null;
    this.events.push(event);
    this.ids.add(event.eventId);
    if (this.events.length > this.maxEvents) {
      for (const dropped of this.events.splice(0, this.events.length - this.maxEvents)) {
        this.ids.delete(dropped.eventId);
      }
    }
    this.persist();
    if (this.autoFlush) void this.flush();
    return event;
  }

  flush(): Promise<FlushResult> {
    if (this.flushing) return this.flushing;
    this.flushing = this.doFlush().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  clear(): void {
    this.ensureLoaded();
    this.events = [];
    this.ids.clear();
    this.failures = 0;
    this.nextAttemptAt = 0;
    this.persist();
  }

  private async doFlush(): Promise<FlushResult> {
    this.ensureLoaded();
    const idle: FlushResult = { sent: 0, remaining: this.events.length, deferred: false, failed: false };
    if (this.events.length === 0) return idle;
    if (this.now().getTime() < this.nextAttemptAt) return { ...idle, deferred: true };
    let sent = 0;
    let failed = false;
    while (this.events.length > 0) {
      const batch = this.events.slice(0, this.batchSize);
      try {
        await this.options.sender(batch);
      } catch {
        this.failures += 1;
        const delay = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (this.failures - 1));
        this.nextAttemptAt = this.now().getTime() + delay;
        this.persist();
        failed = true;
        break;
      }
      const sentIds = new Set(batch.map((event) => event.eventId));
      this.events = this.events.filter((event) => !sentIds.has(event.eventId));
      for (const id of sentIds) this.ids.delete(id);
      sent += batch.length;
      this.failures = 0;
      this.nextAttemptAt = 0;
      this.persist();
    }
    return { sent, remaining: this.events.length, deferred: false, failed };
  }

  private normalize(input: CloudEventInput): CloudEvent {
    const eventId =
      typeof input.eventId === 'string' && input.eventId.trim() ? input.eventId.trim() : this.randomId();
    const timestamp =
      typeof input.timestamp === 'string' && Number.isFinite(Date.parse(input.timestamp))
        ? input.timestamp
        : this.now().toISOString();
    const event: CloudEvent = {
      eventId,
      type: redactString(typeof input.type === 'string' && input.type.trim() ? input.type.trim() : 'unknown').slice(0, 80),
      timestamp,
    };
    if (typeof input.installationId === 'string' && input.installationId) event.installationId = redactString(input.installationId).slice(0, 80);
    if (typeof input.activationGroupId === 'string' && input.activationGroupId) event.activationGroupId = redactString(input.activationGroupId).slice(0, 80);
    if (typeof input.appVersion === 'string' && input.appVersion) event.appVersion = redactString(input.appVersion).slice(0, 40);
    if (typeof input.os === 'string' && input.os) event.os = redactString(input.os).slice(0, 40);
    const payload = redactPayload(input.payload);
    if (payload) event.payload = payload;
    return event;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const stored = readJsonFile<Partial<PersistedQueue>>(this.file);
    if (!stored || !Array.isArray(stored.events)) return;
    this.events = stored.events
      .filter(
        (event): event is CloudEvent =>
          Boolean(event) && typeof event.eventId === 'string' && typeof event.type === 'string',
      )
      // Queues written before the unified access model may still carry a workspace mode.
      .map((event) => {
        const { mode: _mode, ...rest } = event as CloudEvent & { mode?: string };
        return rest;
      });
    this.ids = new Set(this.events.map((event) => event.eventId));
    this.failures = typeof stored.failures === 'number' && stored.failures > 0 ? Math.floor(stored.failures) : 0;
    this.nextAttemptAt = typeof stored.nextAttemptAt === 'number' ? stored.nextAttemptAt : 0;
  }

  private persist(): void {
    try {
      writeJsonFileAtomic(this.file, {
        events: this.events,
        failures: this.failures,
        nextAttemptAt: this.nextAttemptAt,
      } satisfies PersistedQueue);
    } catch {
      /* Queue stays in memory if the disk is unavailable. */
    }
  }
}