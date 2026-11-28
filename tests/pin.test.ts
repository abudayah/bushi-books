import { describe, expect, it } from 'vitest';
import { createDefaultPin, hashPin, isPinFormat, verifyPin } from '../src/main/security/pin';
import { DadSession } from '../src/main/security/session';
import { DEFAULT_PIN } from '../src/shared/limits';

describe('PIN hashing', () => {
  it('accepts the default PIN 1308', () => {
    expect(verifyPin(DEFAULT_PIN, createDefaultPin())).toBe(true);
  });

  it('rejects a wrong PIN', () => {
    expect(verifyPin('1309', createDefaultPin())).toBe(false);
  });

  it('never stores the PIN in plain text', () => {
    const record = hashPin('1308');
    expect(record.hash).not.toContain('1308');
    expect(record.salt).toHaveLength(32);
    expect(record.hash).toHaveLength(128);
  });

  it('uses a fresh salt so identical PINs hash differently', () => {
    expect(hashPin('1308').hash).not.toBe(hashPin('1308').hash);
  });

  it('verifies against an explicit salt', () => {
    const record = hashPin('4271', 'abcd'.repeat(8));
    expect(verifyPin('4271', record)).toBe(true);
    expect(verifyPin('4272', record)).toBe(false);
  });

  it('rejects malformed PINs and records', () => {
    expect(isPinFormat('12345')).toBe(false);
    expect(isPinFormat('12a4')).toBe(false);
    expect(isPinFormat('1234')).toBe(true);
    expect(() => hashPin('12')).toThrow();
    expect(verifyPin('1308', null)).toBe(false);
    expect(verifyPin('1308', { salt: 'x', hash: 'zz', updatedAt: '' })).toBe(false);
  });
});

describe('Dad session', () => {
  it('issues a token for the right PIN and accepts it', () => {
    const session = new DadSession();
    const record = createDefaultPin();
    const result = session.unlock(DEFAULT_PIN, record);
    expect(result.ok).toBe(true);
    expect(result.token).toBeTruthy();
    expect(() => session.require(result.token!)).not.toThrow();
  });

  it('refuses settings writes without a valid token', () => {
    const session = new DadSession();
    expect(() => session.require('made-up')).toThrow(/locked/i);
  });

  it('locks out after five wrong attempts', () => {
    const session = new DadSession();
    const record = createDefaultPin();
    for (let i = 0; i < 4; i += 1) {
      const result = session.unlock('0000', record);
      expect(result.ok).toBe(false);
      expect(result.attemptsLeft).toBe(4 - i);
    }
    const locked = session.unlock('0000', record);
    expect(locked.message).toMatch(/60 seconds/);
    expect(session.unlock(DEFAULT_PIN, record).ok).toBe(false);
  });

  it('invalidates a token when it is locked', () => {
    const session = new DadSession();
    const { token } = session.unlock(DEFAULT_PIN, createDefaultPin());
    session.lock(token!);
    expect(() => session.require(token!)).toThrow();
  });

  it('changes the PIN and invalidates existing tokens', () => {
    const session = new DadSession();
    const record = createDefaultPin();
    const { token } = session.unlock(DEFAULT_PIN, record);
    const next = session.changePin(DEFAULT_PIN, '2468', record);
    expect(verifyPin('2468', next)).toBe(true);
    expect(verifyPin(DEFAULT_PIN, next)).toBe(false);
    expect(() => session.require(token!)).toThrow();
  });

  it('rejects a bad current PIN or a malformed new PIN', () => {
    const session = new DadSession();
    const record = createDefaultPin();
    expect(() => session.changePin('9999', '2468', record)).toThrow(/current PIN/);
    expect(() => session.changePin(DEFAULT_PIN, '24', record)).toThrow(/4 digits/);
    expect(() => session.changePin(DEFAULT_PIN, DEFAULT_PIN, record)).toThrow(/different/);
  });
});