import { randomInt } from 'node:crypto';
import { OneTimeCodePurpose } from '../../entities/otp/one-time-code-purpose.enum.js';

/** No 0, O, 1, I or L, so a code read from an email is not mistyped. 32 symbols, 5 bits each. */
const INVITATION_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITATION_CODE_LENGTH = 10;
const RESET_CODE_LENGTH = 8;

function pick(alphabet: string, length: number): string {
  let code = '';
  for (let i = 0; i < length; i += 1) code += alphabet[randomInt(alphabet.length)];
  return code;
}

/**
 * A new random code from the system's secure random source.
 * Invitation: 10 letters and digits (50 bits). Reset: 8 digits, which is safe
 * because it expires in 15 minutes and allows 5 attempts.
 */
export function generateCode(purpose: OneTimeCodePurpose): string {
  return purpose === OneTimeCodePurpose.Invitation
    ? pick(INVITATION_ALPHABET, INVITATION_CODE_LENGTH)
    : pick('0123456789', RESET_CODE_LENGTH);
}

/** What people type: any case, with spaces or hyphens, is the same code. */
export function normalizeCode(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase();
}

/** The code as shown in an email: invitation codes in two groups of five. */
export function formatCodeForDisplay(code: string, purpose: OneTimeCodePurpose): string {
  return purpose === OneTimeCodePurpose.Invitation
    ? `${code.slice(0, 5)}-${code.slice(5)}`
    : code;
}
