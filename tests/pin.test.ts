import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { hashPin, isPinFormat, needsPinMigration, verifyPin } from '../src/main/security/pin';
import { DadSession } from '../src/main/security/session';

const TEST_PIN = '4271';

describe('PIN hashing', () => {
  it('accepts a valid 4-digit PIN', () => {
    expect(verifyPin(TEST_PIN, hashPin(TEST_PIN))).toBe(true);
  });

  it('rejects a wrong PIN', () => {
    expect(verifyPin('1309', hashPin(TEST_PIN))).toBe(false);
  });

  it('never stores the PIN in plain text', () => {
    const record = hashPin(TEST_PIN);
    expect(record.hash).not.toContain(TEST_PIN);
    expect(record.salt).toHaveLength(32);
    expect(record.hash).toHaveLength(128);
    expect(record.algo).toBe('scrypt');
  });

  it('uses a fresh salt so identical PINs hash differently', () => {
    expect(hashPin(TEST_PIN).hash).not.toBe(hashPin(TEST_PIN).hash);
  });

  it('verifies against an explicit salt', () => {
    const record = hashPin('4271', 'abcd'.repeat(8));
    expect(verifyPin('4271', record)).toBe(true);
    expect(verifyPin('4272', record)).toBe(false);
  });

  it('verifies legacy SHA-256 hashes and flags them for scrypt migration', () => {
    const salt = 'legacy-salt';
    const legacyHash = createHash('sha256').update(`${salt}${TEST_PIN}`).digest('hex');
    const legacyRecord = { salt, hash: legacyHash, updatedAt: '2026-01-01T00:00:00.000Z' };
    expect(needsPinMigration(legacyRecord)).toBe(true);
    expect(verifyPin(TEST_PIN, legacyRecord)).toBe(true);
    expect(verifyPin('9999', legacyRecord)).toBe(false);
    expect(needsPinMigration(hashPin(TEST_PIN))).toBe(false);
  });

  it('rejects malformed PINs and records', () => {
    expect(isPinFormat('12345')).toBe(false);
    expect(isPinFormat('12a4')).toBe(false);
    expect(isPinFormat('1234')).toBe(true);
    expect(() => hashPin('12')).toThrow();
    expect(verifyPin(TEST_PIN, null)).toBe(false);
    expect(verifyPin(TEST_PIN, { salt: 'x', hash: 'zz', updatedAt: '' })).toBe(false);
  });
});

describe('Dad session', () => {
  it('issues a token for the right PIN and accepts it', () => {
    const session = new DadSession();
    const record = hashPin(TEST_PIN);
    const result = session.unlock(TEST_PIN, record);
    expect(result.ok).toBe(true);
    expect(result.token).toBeTruthy();
    expect(() => session.require(result.token!)).not.toThrow();
  });

  it('refuses unlock when no PIN has been created yet', () => {
    const session = new DadSession();
    const result = session.unlock(TEST_PIN, null);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Create a grown-up PIN/i);
  });

  it('refuses settings writes without a valid token', () => {
    const session = new DadSession();
    expect(() => session.require('made-up')).toThrow(/locked/i);
  });

  it('locks out with doubling backoff after five wrong attempts', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      const session = new DadSession();
      const record = hashPin(TEST_PIN);
      for (let i = 0; i < 4; i += 1) {
        const result = session.unlock('0000', record);
        expect(result.ok).toBe(false);
        expect(result.attemptsLeft).toBe(4 - i);
      }
      const locked1 = session.unlock('0000', record);
      expect(locked1.message).toMatch(/60 seconds/);
      expect(session.unlock(TEST_PIN, record).ok).toBe(false);

      vi.advanceTimersByTime(61_000);
      for (let i = 0; i < 4; i += 1) {
        expect(session.unlock('0000', record).ok).toBe(false);
      }
      const locked2 = session.unlock('0000', record);
      expect(locked2.message).toMatch(/120 seconds/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidates a token when it is locked', () => {
    const session = new DadSession();
    const { token } = session.unlock(TEST_PIN, hashPin(TEST_PIN));
    session.lock(token!);
    expect(() => session.require(token!)).toThrow();
  });

  it('keeps an unlocked token active indefinitely until explicitly locked', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      const session = new DadSession();
      const { token } = session.unlock(TEST_PIN, hashPin(TEST_PIN));
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
      expect(session.check(token!)).toBe(true);
      expect(() => session.require(token!)).not.toThrow();
      session.lock(token!);
      expect(session.check(token!)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('changes the PIN and invalidates existing tokens', () => {
    const session = new DadSession();
    const record = hashPin(TEST_PIN);
    const { token } = session.unlock(TEST_PIN, record);
    const next = session.changePin(TEST_PIN, '2468', record);
    expect(verifyPin('2468', next)).toBe(true);
    expect(verifyPin(TEST_PIN, next)).toBe(false);
    expect(() => session.require(token!)).toThrow();
  });

  it('rejects a bad current PIN or a malformed new PIN', () => {
    const session = new DadSession();
    const record = hashPin(TEST_PIN);
    expect(() => session.changePin('9999', '2468', record)).toThrow(/current PIN/);
    expect(() => session.changePin(TEST_PIN, '24', record)).toThrow(/4 digits/);
    expect(() => session.changePin(TEST_PIN, TEST_PIN, record)).toThrow(/different/);
  });
});