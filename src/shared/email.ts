/** Adult/organizer contact email collected at activation; never a child's address. */
export const MAX_EMAIL_LENGTH = 254;

const EMAIL_RE = /^[^\s@,;:<>"'()[\]\\]+@[^\s@,;:<>"'()[\]\\]+\.[^\s@,;:<>"'()[\]\\]{2,}$/;

export function normalizeEmail(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.trim().toLowerCase().slice(0, MAX_EMAIL_LENGTH);
}

export function isValidEmail(input: unknown): boolean {
  const value = normalizeEmail(input);
  return value.length > 0 && value.length <= MAX_EMAIL_LENGTH && EMAIL_RE.test(value);
}