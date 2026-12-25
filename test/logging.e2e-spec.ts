import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { ActivityService } from '../src/domains/activity/activity.service.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { Organization, type OrganizationDocument } from '../src/entities/domains/organizations/organization.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { createTestApp, type TestApp, WEB_ORIGIN } from './helpers/create-test-app.js';

const PASSWORD = 'a-very-secret-password-77';
const EMAIL = 'owner@vouchline.test';

const report = (overrides: Record<string, unknown> = {}) => ({
  message: 'Cannot read properties of undefined',
  stack: 'TypeError: x\n    at render (https://app.test/assets/index.js:1:2)',
  route: '/dashboard',
  platform: 'web',
  appVersion: '1.0.0',
  ...overrides,
});

describe('logging, request ids, the exception filter and crash reports (backend.md 6.5, CLAUDE.md 5.10)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    await Promise.all([users.init(), organizations.init()]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    t.logs.length = 0;
    t.reporter.clear();
    await Promise.all([users.deleteMany({}), organizations.deleteMany({})]);
    const org = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    const passwordHash = await t.moduleRef.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    await users.create({
      firstName: 'Olu', lastName: 'Person', phoneNumber: '0000000000', email: EMAIL, passwordHash,
      status: UserStatus.Active, _organizationId: org._id, isOwner: true,
    });
  });

  describe('request ids', () => {
    it('every response carries a fresh id, and an id sent by the caller is not trusted', async () => {
      const first = await t.webAgent().get('/auth/session').set('X-Request-Id', 'forged-id');
      const second = await t.webAgent().get('/auth/session');
      const ids = [first.headers['x-request-id'], second.headers['x-request-id']];
      expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
      expect(ids[0]).not.toBe('forged-id');
      expect(ids[0]).not.toBe(ids[1]);
    });

    it('a request refused by CSRF protection still has one, and the web origin may read it', async () => {
      const refused = await t.webAgent().post('/auth/login').set('X-Vouchline-Client', 'other').send({});
      expect(refused.status).toBe(403);
      expect(refused.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      const preflight = await t.webAgent().get('/auth/session').set('Origin', WEB_ORIGIN);
      expect(preflight.headers['access-control-expose-headers']).toContain('X-Request-Id');
    });
  });

  describe('the exception filter', () => {
    async function crashSignIn(failure = `write failed for ${EMAIL} password=${PASSWORD} code=12345678`) {
      vi.spyOn(t.moduleRef.get(ActivityService, { strict: false }), 'record').mockRejectedValue(new Error(failure));
      return t.webAgent().post('/auth/login').send({ email: EMAIL, password: PASSWORD });
    }

    it('an unexpected failure answers with a generic 500 that reveals nothing', async () => {
      const response = await crashSignIn();
      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong. Please try again.',
      });
    });

    it('the same request id is on the response, the log line and the error report', async () => {
      const response = await crashSignIn();
      const requestId = response.headers['x-request-id'];
      const entries = t.logs.map((line) => JSON.parse(line));
      const logged = entries.filter((entry) => entry.level === 'error');
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ requestId, context: 'POST /auth/login' });
      expect(t.reporter.captured).toHaveLength(1);
      expect(t.reporter.captured[0]?.kind).toBe('exception');
      expect(t.reporter.captured[0]?.context.requestId).toBe(requestId);
    });

    it('no password, email or code reaches the logs or the error report, and no request body is logged', async () => {
      await crashSignIn();
      const everything = t.logs.join('\n') + JSON.stringify(t.reporter.captured);
      expect(everything).not.toContain(PASSWORD);
      expect(everything).not.toContain(EMAIL);
      expect(everything).not.toContain('12345678');
      expect(everything).toContain('write failed');
    });

    it('the request body is never logged: a password in the body stays out even when the error is unrelated', async () => {
      await crashSignIn('database unavailable');
      const everything = t.logs.join('\n') + JSON.stringify(t.reporter.captured);
      expect(everything).toContain('database unavailable');
      expect(everything).not.toContain(PASSWORD);
      expect(everything).not.toContain(EMAIL);
    });

    it('mistakes by the caller keep their answer and are not reported', async () => {
      const wrongPassword = await t.webAgent().post('/auth/login').send({ email: EMAIL, password: 'nope-nope-nope-1' });
      expect(wrongPassword.status).toBe(401);
      expect(wrongPassword.body.code).toBe('INVALID_CREDENTIALS');
      const unknown = await t.webAgent().get('/team');
      expect(unknown.status).toBe(401);
      const missing = await t.webAgent().get('/no-such-route');
      expect(missing.status).toBe(404);
      expect(t.reporter.captured).toEqual([]);
      expect(t.logs.filter((line) => JSON.parse(line).level === 'error')).toEqual([]);
    });

    it('a request that is not valid JSON is a 400, not a server error, and is not reported', async () => {
      const response = await t
        .webAgent()
        .post('/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email": ');
      expect(response.status).toBe(400);
      expect(t.reporter.captured).toEqual([]);
    });
  });

  describe('client crash reports (CLAUDE.md 5.10)', () => {
    it('accepts a report without a session, answers nothing, and logs and reports one cleaned error', async () => {
      const response = await t.webAgent().post('/client-reports').send(report());
      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      const entry = JSON.parse(t.logs.at(-1)!);
      expect(entry).toMatchObject({
        level: 'error',
        context: 'ClientCrash',
        platform: 'web',
        appVersion: '1.0.0',
        route: '/dashboard',
        requestId: response.headers['x-request-id'],
      });
      expect(t.reporter.captured).toHaveLength(1);
      expect(t.reporter.captured[0]).toMatchObject({
        kind: 'message',
        context: { requestId: response.headers['x-request-id'], tags: { source: 'client', platform: 'web' } },
      });
    });

    it('removes tokens, emails, codes and personal data from what the client sent', async () => {
      await t
        .webAgent()
        .post('/client-reports')
        .send(
          report({
            message: `failed for ada@alpha.test, Bearer abc.def code=12345678`,
            stack: 'Error\n    at https://app.test/accept-invitation#email=ada%40alpha.test&code=AB12C-DE34F',
            route: '/accept-invitation?email=ada@alpha.test#email=ada@alpha.test&code=AB12C-DE34F',
          }),
        )
        .expect(204);
      const everything = t.logs.join('\n') + JSON.stringify(t.reporter.captured);
      expect(everything).not.toMatch(/alpha\.test|AB12C|12345678|abc\.def|ada%40/);
      expect(JSON.parse(t.logs.at(-1)!).route).toBe('/accept-invitation');
    });

    it('refuses anything that is not a small, well-formed report, and logs nothing for it', async () => {
      const bad: unknown[] = [
        {},
        report({ message: '' }),
        report({ message: 'x'.repeat(1001) }),
        report({ stack: 'x'.repeat(8001) }),
        report({ route: 'x'.repeat(301) }),
        report({ platform: 'desktop' }),
        report({ appVersion: 'v 1; drop' }),
        report({ message: { $ne: null } }),
        report({ stack: ['a'] }),
      ];
      for (const body of bad) {
        const response = await t.webAgent().post('/client-reports').send(body as object);
        expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      }
      expect(t.reporter.captured).toEqual([]);
    });

    it('ignores extra fields, so a client cannot add its own data to the log', async () => {
      await t.webAgent().post('/client-reports').send(report({ userId: 'u1', token: 'secret-token-value' })).expect(204);
      const everything = t.logs.join('\n');
      expect(everything).not.toMatch(/secret-token-value|u1/);
    });

    it('is refused when it does not come from the web app (CSRF)', async () => {
      const { default: request } = await import('supertest');
      const response = await request(t.app.getHttpServer())
        .post('/client-reports')
        .set('Origin', 'https://evil.example')
        .send(report());
      expect(response.status).toBe(403);
      expect(t.reporter.captured).toEqual([]);
    });
  });
});
