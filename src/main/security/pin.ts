import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DEFAULT_PIN } from '../../shared/limits';
import type { PinRecord } from '../../shared/types';

const KEY_LENGTH = 64;
const SCRYPT_COST = 16384;

export function isPinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export function hashPin(pin: string, salt: string = randomBytes(16).toString('hex')): PinRecord {
  if (!isPinFormat(pin)) throw new Error('PIN must be exactly 4 digits.');
  const hash = scryptSync(pin, salt, KEY_LENGTH, { N: SCRYPT_COST }).toString('hex');
  return { salt, hash, updatedAt: new Date().toISOString() };
}

export function createDefaultPin(): PinRecord {
  return hashPin(DEFAULT_PIN);
}

export function verifyPin(pin: string, record: PinRecord | null | undefined): boolean {
  if (!record || typeof record.hash !== 'string' || typeof record.salt !== 'string') return false;
  if (!isPinFormat(pin)) return false;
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