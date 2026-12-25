export const RATE_LIMITED_CODE = 'RATE_LIMITED';

/** Key prefix for rate-limit counters in Redis. */
export const RATE_LIMIT_KEY_PREFIX = 'vouchline:rate:';

/** Names of the two limits that apply (a route can override either). */
export const IP_LIMIT = 'default';
export const ACCOUNT_LIMIT = 'account';

/** Every route: per client IP address. */
export const IP_LIMIT_PER_MINUTE = 120;

/** Sign-in style routes, per account email, so attempts spread over many IPs still add up. */
export const ACCOUNT_LIMIT_ATTEMPTS = 10;
export const ACCOUNT_LIMIT_WINDOW_MS = 15 * 60_000;

/** Stricter limit per client IP address on sign-in style routes (login, codes, resets). */
export const SENSITIVE_ROUTE_LIMIT_PER_MINUTE = 10;
export const MINUTE_MS = 60_000;
