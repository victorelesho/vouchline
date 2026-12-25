import { getModelToken } from '@nestjs/mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../src/entities/domains/organizations/organization.schema.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { SEEDED_ROLES } from '../src/entities/domains/roles/seeded-roles.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import {
  ACCOUNT_LIMIT_ATTEMPTS,
  IP_LIMIT_PER_MINUTE,
  SENSITIVE_ROUTE_LIMIT_PER_MINUTE,
} from '../src/rate-limit/rate-limit.constants.js';
import { createTestApp, type TestApp, webHeaders } from './helpers/create-test-app.js';
import type { Model } from 'mongoose';

const PASSWORD = 'a-valid-password-123';

describe('rate limits over HTTP (backend.md 6.3)', () => {
  let t: TestApp;
  const server = () => t.app.getHttpServer();

  /** The API sits behind one proxy, so the client address is what the proxy reports. */
  const loginFrom = (ip: string, email: string, password = 'wrong-password-123') =>
    request(server())
      .post('/auth/login')
      .set(webHeaders)
      .set('X-Forwarded-For', ip)
      .send({ email, password });

  beforeAll(async () => {
    t = await createTestApp({ rateLimit: 'redis' });
    const organizations: Model<OrganizationDocument> = t.moduleRef.get(
      getModelToken(Organization.name),
    );
    const users: Model<UserDocument> = t.moduleRef.get(getModelToken(User.name));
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

  it('sign-in is limited per IP address, and the refusal says when to retry', async () => {
    const ip = '10.1.0.1';
    for (let i = 0; i < SENSITIVE_ROUTE_LIMIT_PER_MINUTE; i += 1) {
      const response = await loginFrom(ip, `nobody${i}@example.test`);
      expect(response.status, `attempt ${i + 1}`).toBe(401);
    }

    const refused = await loginFrom(ip, 'nobody-else@example.test');

    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({
      statusCode: 429,
      code: 'RATE_LIMITED',
      message: 'Too many attempts. Please wait a while and try again.',
    });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('one address being limited does not affect another address', async () => {
    const response = await loginFrom('10.1.0.2', 'owner@example.test', PASSWORD);
    expect(response.status).toBe(200);
  });

  it('guesses at one account from many addresses are still limited, per account', async () => {
    for (let i = 0; i < ACCOUNT_LIMIT_ATTEMPTS; i += 1) {
      const response = await loginFrom(`10.2.0.${i + 1}`, 'target@example.test');
      expect(response.status, `attempt ${i + 1}`).toBe(401);
    }

    // A fresh address, so only the per-account limit can refuse this one.
    const refused = await loginFrom('10.2.1.1', 'Target@Example.test');
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
  });

  it('the account limit is per account: other accounts from a fresh address are unaffected', async () => {
    const response = await loginFrom('10.3.0.1', 'someone-else@example.test');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('a body with no text email is held to the IP limit only, and never crashes the limiter', async () => {
    for (const email of [{ $ne: null }, ['a@b.test'], 42, null]) {
      const response = await request(server())
        .post('/auth/login')
        .set(webHeaders)
        .set('X-Forwarded-For', '10.4.0.1')
        .send({ email, password: 'x' });
      expect([401, 429]).toContain(response.status);
    }
  });

  it('every route has a general per-IP limit', async () => {
    const ip = '10.5.0.1';
    let lastStatus = 0;
    for (let i = 0; i < IP_LIMIT_PER_MINUTE; i += 1) {
      const response = await request(server()).get('/auth/session').set('X-Forwarded-For', ip);
      expect(response.status, `request ${i + 1}`).toBe(401);
      lastStatus = response.status;
    }
    expect(lastStatus).toBe(401);

    const refused = await request(server()).get('/auth/session').set('X-Forwarded-For', ip);
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
  });

  it('forgot password is limited to 3 per email, even from different addresses, and only for that email', async () => {
    const forgot = (ip: string, email: string) =>
      request(server())
        .post('/auth/password/forgot')
        .set(webHeaders)
        .set('X-Forwarded-For', ip)
        .send({ email });

    for (let i = 0; i < 3; i += 1) {
      const response = await forgot(`10.7.0.${i + 1}`, i === 1 ? 'Victim@Example.test' : 'victim@example.test');
      expect(response.status, `request ${i + 1}`).toBe(202);
    }
    const refused = await forgot('10.7.1.1', 'victim@example.test');
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');

    expect((await forgot('10.7.2.1', 'someone-else@example.test')).status).toBe(202);
  });

  it('changing a password is limited to 5 per signed-in user, and the limit follows the user, not the address', async () => {
    const browser = request.agent(server()).set(webHeaders).set('X-Forwarded-For', '10.8.0.1');
    await browser.post('/auth/login').send({ email: 'owner@example.test', password: PASSWORD }).expect(200);

    const change = (ip: string) =>
      browser
        .post('/auth/password/change')
        .set('X-Forwarded-For', ip)
        .send({ currentPassword: 'not-my-current-password', newPassword: 'a-brand-new-password-456' });

    for (let i = 0; i < 5; i += 1) {
      expect((await change(`10.8.1.${i + 1}`)).status, `attempt ${i + 1}`).toBe(400);
    }
    const refused = await change('10.8.2.1');
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
  });

  it('invitations are limited to 20 per owner, counted for the owner and not for the address', async () => {
    const roles: Model<RoleDocument> = t.moduleRef.get(getModelToken(Role.name));
    await roles.deleteMany({});
    await roles.create(SEEDED_ROLES.map((role) => ({ ...role })));
    const browser = request.agent(server()).set(webHeaders).set('X-Forwarded-For', '10.9.0.1');
    await browser.post('/auth/login').send({ email: 'owner@example.test', password: PASSWORD }).expect(200);

    const invite = (n: number) =>
      browser
        .post('/team/members')
        .set('X-Forwarded-For', `10.9.${n}.1`) // a different address each time
        .send({
          firstName: 'Ben',
          lastName: 'Okafor',
          email: `member${n}@example.test`,
          phoneNumber: '08012345678',
          roleCode: RoleCode.Reviewer,
        });

    for (let n = 1; n <= 20; n += 1) {
      expect((await invite(n)).status, `invitation ${n}`).toBe(201);
    }
    const refused = await invite(21);
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
    // 21 sequential invitations, each hashing a code: slow under load, so it gets a longer time budget.
  }, 60_000);

  it('crash reports are limited to 10 a minute per IP address', async () => {
    const browser = request.agent(server()).set(webHeaders).set('X-Forwarded-For', '10.8.0.1');
    const body = { message: 'boom', route: '/x', platform: 'web', appVersion: '1.0.0' };
    for (let n = 1; n <= 10; n += 1) {
      expect((await browser.post('/client-reports').send(body)).status, `report ${n}`).toBe(204);
    }
    const refused = await browser.post('/client-reports').send(body);
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
  });

  it('a CSRF-refused request is not counted against the sign-in limit', async () => {
    const ip = '10.6.0.1';
    for (let i = 0; i < SENSITIVE_ROUTE_LIMIT_PER_MINUTE + 5; i += 1) {
      const response = await request(server())
        .post('/auth/login')
        .set('Origin', 'https://evil.example')
        .set('X-Forwarded-For', ip)
        .send({ email: 'owner@example.test', password: PASSWORD });
      expect(response.status).toBe(403);
    }
    const real = await loginFrom(ip, 'owner@example.test', PASSWORD);
    expect(real.status).toBe(200);
  });
});
