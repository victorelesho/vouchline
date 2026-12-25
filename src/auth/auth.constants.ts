/**
 * Maximum concurrent sessions per user (a session is a device). Held in this
 * one place, not in the environment (backend.md 6.4). Nothing else may assume
 * a particular number.
 */
export const MAX_SESSIONS_PER_USER = 3;

/**
 * Effective permissions are recomputed once the snapshot in the session is
 * older than this (backend.md 6.14). Not an environment variable.
 */
export const PERMISSION_REFRESH_INTERVAL_SECONDS = 180;

export const SESSION_COOKIE_NAME = 'vouchline.sid';

/** Machine-readable codes every client handles. */
export enum AuthErrorCode {
  Unauthenticated = 'UNAUTHENTICATED',
  SessionSignedInElsewhere = 'SESSION_SIGNED_IN_ELSEWHERE',
  SessionEnded = 'SESSION_ENDED',
  InvalidCredentials = 'INVALID_CREDENTIALS',
  Forbidden = 'FORBIDDEN',
  /** Wrong, expired, used or unknown code: one answer for all, so nothing is revealed (R44). */
  InvalidOrExpiredCode = 'INVALID_OR_EXPIRED_CODE',
  InvalidCurrentPassword = 'INVALID_CURRENT_PASSWORD',
  /** The password was changed by another request at the same moment. */
  PasswordChangeConflict = 'PASSWORD_CHANGE_CONFLICT',
}
