import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { PinRecord } from '../../shared/types';

const KEY_LENGTH = 64;
const SCRYPT_COST = 16384;

export function isPinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export function hashPin(pin: string, salt: string = randomBytes(16).toString('hex')): PinRecord {
  if (!isPinFormat(pin)) throw new Error('PIN must be exactly 4 digits.');
  const hash = scryptSync(pin, salt, KEY_LENGTH, { N: SCRYPT_COST }).toString('hex');
  return { salt, hash, updatedAt: new Date().toISOString(), algo: 'scrypt' };
}

export function needsPinMigration(record: PinRecord | null | undefined): boolean {
  if (!record || typeof record.hash !== 'string') return false;
  return record.algo !== 'scrypt' && record.hash.length === 64;
}

function verifyLegacySha256(pin: string, record: PinRecord): boolean {
  const expected = Buffer.from(record.hash, 'hex');
  if (expected.length !== 32) return false;
  for (const input of [`${record.salt}${pin}`, `${pin}${record.salt}`, pin]) {
    const candidate = createHash('sha256').update(input).digest();
    if (timingSafeEqual(candidate, expected)) return true;
  }
  return false;
}

export function verifyPin(pin: string, record: PinRecord | null | undefined): boolean {
  if (!record || typeof record.hash !== 'string' || typeof record.salt !== 'string') return false;
  if (!isPinFormat(pin)) return false;
  if (needsPinMigration(record)) {
    return verifyLegacySha256(pin, record);
  }
  let candidate: Buffer;
  try {
    candidate = scryptSync(pin, record.salt, KEY_LENGTH, { N: SCRYPT_COST });
  } catch {
    return false;
  }
  const expected = Buffer.from(record.hash, 'hex');
  if (expected.length !== candidate.length) return false;
  return timingSafeEqual(candidate, expected);
}