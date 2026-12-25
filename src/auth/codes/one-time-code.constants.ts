import { OneTimeCodePurpose } from '../../entities/otp/one-time-code-purpose.enum.js';

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** R52: every invitation code works once, expires after 72 hours, and allows 5 attempts. */
export const INVITATION_CODE_LIFETIME_HOURS = 72;
/** R45: a password reset code works once, expires after 15 minutes, and allows 5 attempts. */
export const PASSWORD_RESET_CODE_LIFETIME_MINUTES = 15;
export const MAX_CODE_ATTEMPTS = 5;

export const CODE_LIFETIME_MS: Record<OneTimeCodePurpose, number> = {
  [OneTimeCodePurpose.Invitation]: INVITATION_CODE_LIFETIME_HOURS * HOUR_MS,
  [OneTimeCodePurpose.PasswordReset]: PASSWORD_RESET_CODE_LIFETIME_MINUTES * MINUTE_MS,
};
