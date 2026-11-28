import { randomBytes } from 'node:crypto';
import type { UnlockResult } from '../../shared/ipc';
import type { PinRecord } from '../../shared/types';
import { hashPin, isPinFormat, verifyPin } from './pin';

const TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;

/** Short-lived unlock tokens so Dad's PIN is never sent on every settings write. */
export class DadSession {
  private readonly tokens = new Map<string, number>();
  private failures = 0;
  private lockedUntil = 0;

  unlock(pin: string, record: PinRecord): UnlockResult {
    const now = Date.now();
    if (now < this.lockedUntil) {
      const seconds = Math.ceil((this.lockedUntil - now) / 1000);
      return { ok: false, token: null, message: `Too many tries. Wait ${seconds}s.`, attemptsLeft: 0 };
    }
    if (verifyPin(pin, record)) {
      this.failures = 0;
      const token = randomBytes(24).toString('hex');
      this.tokens.set(token, now + TOKEN_TTL_MS);
      return { ok: true, token, message: 'Welcome back, Dad.', attemptsLeft: MAX_ATTEMPTS };
    }
    this.failures += 1;
    if (this.failures >= MAX_ATTEMPTS) {
      this.lockedUntil = now + LOCKOUT_MS;
      this.failures = 0;
      return { ok: false, token: null, message: 'Too many tries. Locked for 60 seconds.', attemptsLeft: 0 };
    }
    return {
      ok: false,
      token: null,
      message: 'That PIN is not right.',
      attemptsLeft: MAX_ATTEMPTS - this.failures,
    };
  }

  check(token: string): boolean {
    const expiry = this.tokens.get(token);
    if (!expiry) return false;
    if (Date.now() > expiry) {
      this.tokens.delete(token);
      return false;
    }
    this.tokens.set(token, Date.now() + TOKEN_TTL_MS);
    return true;
  }

  require(token: string): void {
    if (!this.check(token)) throw new Error('Dad settings are locked. Enter the PIN again.');
  }

  lock(token: string): void {
    this.tokens.delete(token);
  }

  changePin(currentPin: string, newPin: string, record: PinRecord): PinRecord {
    if (!verifyPin(currentPin, record)) throw new Error('The current PIN is not right.');
    if (!isPinFormat(newPin)) throw new Error('The new PIN must be exactly 4 digits.');
    if (newPin === currentPin) throw new Error('Pick a different PIN.');
    const next = hashPin(newPin);
    this.tokens.clear();
    return next;
  }
}