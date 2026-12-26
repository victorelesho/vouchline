const EMAIL_ADDRESS = /[^\s<>"',;:()]+@[^\s<>"',;:()]+/g;
const MAX_LENGTH = 240;

/** Replaces anything that looks like an email address, and shortens long text. */
function clean(text: string): string {
  const safe = text.replace(EMAIL_ADDRESS, '[address]').replace(/\s+/g, ' ').trim();
  return safe.length > MAX_LENGTH ? `${safe.slice(0, MAX_LENGTH)}…` : safe;
}

/**
 * Describes why a mail server refused or never answered, for the log: the error's code
 * (such as EAUTH or ECONNECTION), the SMTP command and reply code, and the server's own
 * words. Email addresses are removed, so the recipient never reaches the log, and no
 * credential is ever part of these fields.
 */
export function describeMailFailure(cause: unknown): string {
  if (!(cause instanceof Error)) return 'unknown error';
  const fields = cause as Error & {
    code?: unknown;
    command?: unknown;
    responseCode?: unknown;
    syscall?: unknown;
  };
  const parts: string[] = [];
  for (const [label, value] of [
    ['error', fields.code],
    ['command', fields.command],
    ['responseCode', fields.responseCode],
    ['syscall', fields.syscall],
  ] as const) {
    if (typeof value === 'string' || typeof value === 'number') parts.push(`${label}=${value}`);
  }
  parts.push(`message=${clean(cause.message)}`);
  return parts.join(' ');
}
