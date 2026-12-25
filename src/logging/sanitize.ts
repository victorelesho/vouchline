import { REDACTED } from './logging.constants.js';

/** Key names (ignoring case and punctuation) whose values are never logged or sent. */
const SENSITIVE_KEY_PARTS = [
  'password', 'passwd', 'token', 'secret', 'cookie', 'authorization', 'otp', 'session', 'csrf',
  'email', 'phone', 'firstname', 'lastname', 'middlename', 'fullname', 'hash', 'apikey', 'dsn',
  'privatekey', 'credential',
];
const SENSITIVE_EXACT_KEYS = new Set(['code', 'displaycode', 'auth', 'key', 'body', 'data']);

const MAX_DEPTH = 5;
const MAX_ITEMS = 20;
const MAX_TEXT = 4000;

function isSensitiveKey(key: string): boolean {
  const plain = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_EXACT_KEYS.has(plain) || SENSITIVE_KEY_PARTS.some((part) => plain.includes(part));
}

/**
 * Removes what must never leave the server from free text: email addresses,
 * values after `#` or `?` in links (our invitation links carry the email and
 * code after a `#`), `code=`/`token=` pairs, bearer tokens, invitation codes
 * and long token-like strings. Stack traces and error messages go through this.
 */
export function scrubText(text: string): string {
  return text
    .slice(0, MAX_TEXT)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/#[^\s'")]*=[^\s'")]*/g, '#[removed]')
    .replace(/\?[^\s'")#]*=[^\s'")#]*/g, '?[removed]')
    .replace(/\b(code|token|password|otp|secret|session|sid)=[^\s&'"]+/gi, '$1=[removed]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [removed]')
    .replace(/\b[A-Z0-9]{5}-[A-Z0-9]{5}\b/g, '[code]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[removed]');
}

/** A screen path with no query, no fragment and no ids in it. */
export function scrubRoute(route: string): string {
  const path = route.split(/[?#]/, 1)[0] ?? '';
  return scrubText(path.replace(/\/[a-f0-9]{24}(?=\/|$)/gi, '/:id')).slice(0, 300);
}

/** A copy of any value that is safe to log: sensitive keys redacted, text scrubbed, size bounded. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') return scrubText(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return `[${typeof value}]`;
  if (depth >= MAX_DEPTH) return '[too deep]';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubText(value.message),
      ...(value.stack ? { stack: scrubText(value.stack) } : {}),
    };
  }
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((item) => sanitize(item, depth + 1));
  const result: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value).slice(0, MAX_ITEMS)) {
    result[key] = isSensitiveKey(key) ? REDACTED : sanitize(inner, depth + 1);
  }
  return result;
}
