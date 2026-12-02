import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function randomChunk(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function generateActivationCode(): { plain: string; hash: string; preview: string } {
  const part1 = randomChunk(4);
  const part2 = randomChunk(4);
  const plain = `BUSHI-${part1}-${part2}`;
  return {
    plain,
    hash: sha256(normalizeCode(plain)),
    preview: `BUSHI-****-${part2}`,
  };
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

export function generateInstallationToken(): { plain: string; hash: string } {
  const plain = `bb_inst_${randomBytes(24).toString('base64url')}`;
  return { plain, hash: sha256(plain) };
}

export function generateId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

export function utcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function nextUtcResetIso(date = new Date()): string {
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0));
  return next.toISOString();
}

const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9_-]{8,}/g,
  /bb_inst_[a-zA-Z0-9_-]+/g,
  // Before the code pattern so a code-shaped local part is scrubbed as one email.
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /BUSHI-[A-Za-z0-9-]+/gi,
  /Bearer\s+[a-zA-Z0-9._~+/=-]+/gi,
  /Basic\s+[a-zA-Z0-9._~+/=-]{12,}/gi,
  /(?:AKIA|ASIA)[0-9A-Z]{16}/g,
  /ABSK[A-Za-z0-9+/=_-]{16,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AQ\.[0-9A-Za-z_-]{20,}/g,
];

export function redactText(input: string): string {
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }
  return out;
}

/** Mirrors the client blocklist so pilot-era rows cannot carry child data or prompts to Admin. */
const BLOCKED_KEY_RE =
  /^(?:api.?key|secret|token|authorization|password|storytext|story_text|prompt|negativeprompt|email|rawtext|instruction|compiledtext|childname|child_name|studentname|profilename|readername|displayname|profile|profiles|age|dob|birthdate|transcript|transcription|recording|audio|audiodata|audiobase64|voiceblob|blob|base64|imagedata|imagebase64|dataurl|text|story|content|messages|pdf|bookfile|illustration|illustrations)$/i;

const MAX_STRING_LENGTH = 240;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_OBJECT_KEYS = 24;

function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    const out = redactText(value);
    return out.length > MAX_STRING_LENGTH ? `${out.slice(0, MAX_STRING_LENGTH)}…[truncated]` : out;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean' || value === null) return value;
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => redactValue(item, depth + 1) ?? null);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (count >= MAX_OBJECT_KEYS) break;
      if (BLOCKED_KEY_RE.test(k)) continue;
      const redacted = redactValue(v, depth + 1);
      if (redacted === undefined) continue;
      out[k] = redacted;
      count += 1;
    }
    return out;
  }
  return undefined;
}

export function redactObject(value: unknown): unknown {
  return redactValue(value, 0);
}
