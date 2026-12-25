import { describe, expect, it } from 'vitest';
import { REDACTED } from './logging.constants.js';
import { sanitize, scrubRoute, scrubText } from './sanitize.js';

describe('scrubText (backend.md 6.5)', () => {
  it('removes email addresses, and what follows # or ? in a link', () => {
    const text =
      'failed for ada@alpha.test at https://app.test/accept-invitation#email=ada%40alpha.test&code=AB12C-DE34F and /x?token=abc&y=1';
    const clean = scrubText(text);
    expect(clean).not.toMatch(/alpha\.test|AB12C|token=abc/);
    expect(clean).toContain('/accept-invitation#[removed]');
  });

  it('removes bearer tokens, code and password pairs, invitation codes and long token-like strings', () => {
    const clean = scrubText(
      `Bearer abc.def-ghi code=12345678 password=hunter2 AB12C-DE34F ${'a1'.repeat(20)} keep this`,
    );
    expect(clean).toBe('Bearer [removed] code=[removed] password=[removed] [code] [removed] keep this');
  });

  it('leaves ordinary text and 24-character ids alone', () => {
    expect(scrubText('Cannot read properties of undefined at 6b2e3e816c86c887ea59760b')).toBe(
      'Cannot read properties of undefined at 6b2e3e816c86c887ea59760b',
    );
  });
});

describe('scrubRoute', () => {
  it('drops the query and fragment and replaces ids', () => {
    expect(scrubRoute('/reset-password?x=1#email=a@b.test&code=1')).toBe('/reset-password');
    expect(scrubRoute('/team/6b2e3e816c86c887ea59760b/role')).toBe('/team/:id/role');
  });
});

describe('sanitize', () => {
  it('redacts sensitive keys at any depth, whatever their spelling', () => {
    const clean = sanitize({
      passwordHash: 'x',
      Password: 'x',
      'x-session-id': 'x',
      cookie: 'x',
      Authorization: 'x',
      code: '12345678',
      otp: '1',
      email: 'a@b.test',
      firstName: 'Ada',
      phoneNumber: '1',
      body: { anything: 1 },
      nested: { deep: { csrfToken: 'x', status: 'ACTIVE' } },
      statusCode: 500,
    }) as Record<string, unknown> & { nested: { deep: unknown }; statusCode: unknown };
    for (const key of ['passwordHash', 'Password', 'x-session-id', 'cookie', 'Authorization', 'code', 'otp', 'email', 'firstName', 'phoneNumber', 'body']) {
      expect(clean[key], key).toBe(REDACTED);
    }
    expect(clean.nested.deep).toEqual({ csrfToken: REDACTED, status: 'ACTIVE' });
    expect(clean.statusCode).toBe(500);
  });

  it('cleans errors, bounds size and depth, and survives cycles', () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(JSON.stringify(sanitize(loop))).toContain('[too deep]');
    const error = sanitize(new Error('bad ada@alpha.test')) as { message: string };
    expect(error.message).toBe('bad [email]');
    expect((sanitize(Array.from({ length: 100 }, (_, i) => i)) as number[]).length).toBe(20);
  });
});
