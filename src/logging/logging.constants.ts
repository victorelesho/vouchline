/** Sent on every response, so a person can quote it and we can find the log lines and the Sentry event. */
export const REQUEST_ID_HEADER = 'X-Request-Id';

/** Where finished log lines go. Production writes to the process output; tests capture them. */
export const LOG_SINK = Symbol('LOG_SINK');
/** What error reports go to (Sentry in production, nothing elsewhere). */
export const ERROR_REPORTER = Symbol('ERROR_REPORTER');

export const REDACTED = '[redacted]';

export const INTERNAL_ERROR_CODE = 'INTERNAL_ERROR';
