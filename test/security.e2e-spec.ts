import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME } from '../src/auth/auth.constants.js';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../src/entities/domains/organizations/organization.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import {
  CLIENT_HEADER_NAME,
  CLIENT_HEADER_VALUE,
} from '../src/security/security.constants.js';
import { createTestApp, type TestApp, WEB_ORIGIN } from './helpers/create-test-app.js';

const PASSWORD = 'a-valid-password-123';

describe('CSRF and CORS (backend.md 6.3)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  const server = () => t.app.getHttpServer();
  const login = (headers: Record<string, string>) =>
    request(server())
      .post('/auth/login')
      .set(headers)
      .send({ email: 'owner@example.test', password: PASSWORD });

  const fromWebApp = { Origin: WEB_ORIGIN, [CLIENT_HEADER_NAME]: CLIENT_HEADER_VALUE };

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    const hasher = t.moduleRef.get(PasswordHasher);
    const org = await organizations.create({
      name: 'Vouchline',
      domain: OrganizationDomain.Internal,
    });
    await users.create({
      firstName: 'Test',
      lastName: 'Owner',
      email: 'owner@example.test',
      phoneNumber: '0000000000',
      _organizationId: org._id,
      isOwner: true,
      status: UserStatus.Active,
      passwordHash: await hasher.hash(PASSWORD),
    });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  describe('CSRF protection', () => {
    it('a request from the web app (right Origin and header) goes through', async () => {
      await login(fromWebApp).expect(200);
    });

    it('refuses a state-changing request with no Origin', async () => {
      const response = await login({ [CLIENT_HEADER_NAME]: CLIENT_HEADER_VALUE });
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('CSRF_REJECTED');
    });

    it('refuses a request from any other origin, including a sibling subdomain and the null origin', async () => {
      for (const origin of [
        'https://evil.example',
        'http://evil.localhost:5173',
        'http://localhost:5174',
        'https://localhost:5173',
        `${WEB_ORIGIN}.evil.example`,
        'null',
      ]) {
        const response = await login({
          Origin: origin,
          [CLIENT_HEADER_NAME]: CLIENT_HEADER_VALUE,
        });
        expect(response.status, origin).toBe(403);
        expect(response.body.code, origin).toBe('CSRF_REJECTED');
      }
    });

    it('refuses a request from the right origin without the custom header, or with a wrong value', async () => {
      await login({ Origin: WEB_ORIGIN }).expect(403);
      await login({ Origin: WEB_ORIGIN, [CLIENT_HEADER_NAME]: 'mobile' }).expect(403);
    });

    it('does not use Sec-Fetch-Site: same-site is also true for a hostile sibling subdomain', async () => {
      const response = await login({
        'Sec-Fetch-Site': 'same-site',
        [CLIENT_HEADER_NAME]: CLIENT_HEADER_VALUE,
      });
      expect(response.status).toBe(403);
    });

    it('refuses every state-changing method, and lets safe methods through', async () => {
      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        const response = await request(server())[method]('/auth/logout');
        expect(response.status, method).toBe(403);
      }
      // Safe methods do not change anything; no Origin or header needed.
      const response = await request(server()).get('/auth/session');
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('UNAUTHENTICATED');
    });

    it('a forged request carrying the victim cookie is refused and the session survives', async () => {
      const victim = t.webAgent();
      await victim
        .post('/auth/login')
        .send({ email: 'owner@example.test', password: PASSWORD })
        .expect(200);
      const cookie = await victim.get('/auth/session').then((r) =>
        (r.headers['set-cookie'] as unknown as string[])
          .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))!
          .split(';')[0],
      );

      // What a malicious page can do: the browser attaches the cookie, but the
      // page cannot set our header or a matching Origin.
      const forged = await request(server())
        .post('/auth/logout')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie);
      expect(forged.status).toBe(403);

      await victim.get('/auth/session').expect(200);
    });

    it('a refused request never reaches the session store', async () => {
      const before = await countKeys(t);
      await request(server()).post('/auth/login').send({ email: 'a@b.test', password: 'x' });
      expect(await countKeys(t)).toBe(before);
    });
  });

  describe('CORS', () => {
    it('answers the preflight for the web origin, allowing credentials and our header', async () => {
      const response = await request(server())
        .options('/auth/login')
        .set('Origin', WEB_ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', `content-type,${CLIENT_HEADER_NAME.toLowerCase()}`);

      expect(response.status).toBeLessThan(300);
      expect(response.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
      expect(response.headers['access-control-allow-credentials']).toBe('true');
      expect(response.headers['access-control-allow-headers']?.toLowerCase()).toContain(
        CLIENT_HEADER_NAME.toLowerCase(),
      );
    });

    it('never allows another origin, and never answers with a wildcard', async () => {
      for (const origin of ['https://evil.example', 'http://evil.localhost:5173', 'null']) {
        const preflight = await request(server())
          .options('/auth/login')
          .set('Origin', origin)
          .set('Access-Control-Request-Method', 'POST');
        expect(preflight.headers['access-control-allow-origin'], origin).toBeUndefined();

        const actual = await request(server()).get('/auth/session').set('Origin', origin);
        expect(actual.headers['access-control-allow-origin'], origin).toBeUndefined();
      }
      const fromWeb = await request(server()).get('/auth/session').set('Origin', WEB_ORIGIN);
      expect(fromWeb.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
      expect(fromWeb.headers['access-control-allow-origin']).not.toBe('*');
    });

    it('a trailing slash in the configured origin does not lock everyone out', async () => {
      // The origin is normalised from the configured value; see web-origin.ts.
      const { getWebOrigin } = await import('../src/security/web-origin.js');
      const config = { get: () => `${WEB_ORIGIN}/` };
      expect(getWebOrigin(config as never)).toBe(WEB_ORIGIN);
    });
  });
});

async function countKeys(t: TestApp): Promise<number> {
  let count = 0;
  // Only this app's keys: other test files run in parallel against the same Redis.
  for await (const keys of t.redis.scanStream({ match: `${t.keyPrefix}*`, count: 200 })) {
    count += (keys as string[]).length;
  }
  return count;
}
