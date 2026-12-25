import { applyDecorators, SetMetadata } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ACCOUNT_LIMIT,
  ACCOUNT_LIMIT_WINDOW_MS,
  IP_LIMIT,
  MINUTE_MS,
  SENSITIVE_ROUTE_LIMIT_PER_MINUTE,
} from './rate-limit.constants.js';

export const LIMIT_BY_ACCOUNT_KEY = 'rate-limit:by-account';

/** Who the per-account limit counts: the email in the body, or the signed-in user. */
export type AccountTracker = 'email' | 'user';

export interface SensitiveRouteOptions {
  /** Attempts per account in the account window. Leave out for the app-wide default. */
  accountLimit?: number;
  /** Default `email`. Use `user` on routes that need a session and carry no email. */
  trackBy?: AccountTracker;
}

/**
 * For routes where someone guesses secrets (sign-in, one-time codes, password
 * reset): a stricter limit per IP address, plus a limit per account. By
 * default the account is the email in the request body, and a body without a
 * text email is only held to the IP limit.
 */
export const SensitiveRoute = (options: SensitiveRouteOptions = {}) =>
  applyDecorators(
    Throttle({
      [IP_LIMIT]: { limit: SENSITIVE_ROUTE_LIMIT_PER_MINUTE, ttl: MINUTE_MS },
      ...(options.accountLimit === undefined
        ? {}
        : { [ACCOUNT_LIMIT]: { limit: options.accountLimit, ttl: ACCOUNT_LIMIT_WINDOW_MS } }),
    }),
    SetMetadata(LIMIT_BY_ACCOUNT_KEY, options.trackBy ?? 'email'),
  );
