import type { ErrorEvent } from '@sentry/nestjs';
import { describe, expect, it } from 'vitest';
import { scrubEvent } from './sentry-error-reporter.js';

describe('scrubEvent (the last clean-up before Sentry, backend.md 6.5)', () => {
  it('removes the request, user, breadcrumbs and local variables, and cleans text and extras', () => {
    const event = {
      type: undefined,
      message: 'failed for ada@alpha.test',
      request: { url: 'https://api.test/x', cookies: { sid: 'x' }, data: { password: 'p' }, headers: { cookie: 'x' } },
      user: { email: 'ada@alpha.test', ip_address: '1.2.3.4' },
      breadcrumbs: [{ message: 'GET /x?token=abc&y=1' }],
      extra: { stack: 'at x#email=a@b.test&code=1', password: 'p' },
      exception: {
        values: [
          {
            value: 'bad code=12345678',
            stacktrace: { frames: [{ vars: { password: 'p' }, context_line: 'const password = "p"', filename: 'a.js' }] },
          },
        ],
      },
    } as unknown as ErrorEvent;

    const clean = scrubEvent(event);

    expect(clean.request).toBeUndefined();
    expect(clean.user).toBeUndefined();
    expect(clean.breadcrumbs).toBeUndefined();
    expect(clean.message).toBe('failed for [email]');
    expect(clean.exception?.values?.[0]?.value).toBe('bad code=[removed]');
    expect(clean.exception?.values?.[0]?.stacktrace?.frames?.[0]).toEqual({ filename: 'a.js' });
    expect(JSON.stringify(clean)).not.toMatch(/alpha\.test|a@b\.test|"p"|abc/);
  });
});
