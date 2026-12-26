import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_SESSIONS_PER_USER,
  PERMISSION_REFRESH_INTERVAL_SECONDS,
  SESSION_COOKIE_NAME,
} from '../src/auth/auth.constants.js';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { SessionEndReason } from '../src/auth/session/session-end-reason.enum.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { OrganizationStatus } from '../src/entities/domains/organizations/organization-status.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../src/entities/domains/organizations/organization.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { createTestApp, type TestApp, webHeaders } from './helpers/create-test-app.js';

const PASSWORD = 'a-valid-password-123';

describe('sessions over HTTP (backend.md 6.3, 6.4, 6.14)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let roles: Model<RoleDocument>;
  let hasher: PasswordHasher;
  let vouchline: OrganizationDocument;
  let investeeOrg: OrganizationDocument;

  const server = () => t.app.getHttpServer();
  const agent = () => t.webAgent();
  const signIn = (browser: ReturnType<typeof agent>, email: string, password = PASSWORD) =>
    browser.post('/auth/login').send({ email, password });

  async function createUser(overrides: Partial<User> & { email: string }) {
    return users.create({
      firstName: 'Test',
      lastName: 'Person',
      phoneNumber: '0000000000',
      _organizationId: vouchline._id,
      status: UserStatus.Active,
      passwordHash: await hasher.hash(PASSWORD),
      ...overrides,
    });
  }

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    roles = t.moduleRef.get(getModelToken(Role.name));
    hasher = t.moduleRef.get(PasswordHasher);
    await Promise.all([users.init(), organizations.init(), roles.init()]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    await Promise.all([users.deleteMany({}), organizations.deleteMany({}), roles.deleteMany({})]);
    vouchline = await organizations.create({
      name: 'Vouchline',
      domain: OrganizationDomain.Internal,
    });
    investeeOrg = await organizations.create({
      name: 'Alpha Commodities',
      domain: OrganizationDomain.Investee,
    });
  });

  describe('signing in', () => {
    it('returns display data and a secure session cookie, never a hash', async () => {
      await createUser({
        email: 'owner@example.test',
        isOwner: true,
        firstName: 'Ola',
        middleName: 'B',
      });

      const response = await signIn(agent(), 'Owner@Example.test');

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        firstName: 'Ola',
        middleName: 'B',
        lastName: 'Person',
        email: 'owner@example.test',
        isOwner: true,
        organization: { name: 'Vouchline', domain: 'INTERNAL' },
        businessTimezone: 'Africa/Lagos',
        currencyExponents: { NGN: 2, USD: 2 },
      });
      expect(response.body.permissions.length).toBeGreaterThan(0);
      expect(JSON.stringify(response.body)).not.toContain('argon2');
      expect(JSON.stringify(response.body)).not.toContain('passwordHash');

      const cookie = (response.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith(`${SESSION_COOKIE_NAME}=`),
      )!;
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
    });

    it('the session id changes at sign-in, so a planted id is never kept', async () => {
      await createUser({ email: 'owner@example.test', isOwner: true });
      const planted = `${SESSION_COOKIE_NAME}=s%3Aplanted-by-an-attacker.invalidsignature`;

      const response = await request(server())
        .post('/auth/login')
        .set(webHeaders)
        .set('Cookie', planted)
        .send({ email: 'owner@example.test', password: PASSWORD });

      expect(response.status).toBe(200);
      const issued = (response.headers['set-cookie'] as unknown as string[])[0];
      expect(issued).not.toContain('planted-by-an-attacker');
    });

    it('signing in again in the same browser replaces that browser session', async () => {
      const user = await createUser({ email: 'owner@example.test', isOwner: true });
      const browser = agent();
      await signIn(browser, 'owner@example.test').expect(200);
      await signIn(browser, 'owner@example.test').expect(200);
      await browser.get('/auth/session').expect(200);
      expect(await t.store.countUserSessions(user._id.toHexString())).toBe(1);
    });

    it('every failure looks the same, so nothing reveals whether an account exists', async () => {
      await createUser({ email: 'real@example.test', isOwner: true });
      await createUser({ email: 'gone@example.test', status: UserStatus.Deactivated });
      await createUser({ email: 'invited@example.test', status: UserStatus.Invited });
      const archived = await organizations.create({
        name: 'Old Org',
        domain: OrganizationDomain.Investor,
        status: OrganizationStatus.Archived,
      });
      await createUser({ email: 'archived@example.test', _organizationId: archived._id });

      const attempts = [
        ['nobody@example.test', PASSWORD],
        ['real@example.test', 'wrong-password-123'],
        ['gone@example.test', PASSWORD],
        ['invited@example.test', PASSWORD],
        ['archived@example.test', PASSWORD],
      ];
      const bodies = [];
      for (const [email, password] of attempts) {
        const response = await signIn(agent(), email, password);
        expect(response.status, email).toBe(401);
        bodies.push(response.body);
      }
      for (const body of bodies) {
        expect(body).toEqual({
          statusCode: 401,
          code: 'INVALID_CREDENTIALS',
          message: 'Incorrect email or password.',
        });
      }
    });

    it('a body of objects or arrays is rejected and never reaches a query', async () => {
      await createUser({ email: 'real@example.test', isOwner: true });
      const attacks = [
        { email: { $ne: null }, password: { $ne: null } },
        { email: { $gt: '' }, password: PASSWORD },
        { email: 'real@example.test', password: { $ne: 'x' } },
        { email: ['real@example.test'], password: [PASSWORD] },
        { email: 'real@example.test' },
        {},
      ];
      for (const body of attacks) {
        const response = await agent().post('/auth/login').send(body);
        expect(response.status, JSON.stringify(body)).toBe(401);
        expect(response.body.code).toBe('INVALID_CREDENTIALS');
      }
    });

    it('an oversized password is refused before any hashing', async () => {
      await createUser({ email: 'real@example.test', isOwner: true });
      const response = await signIn(agent(), 'real@example.test', 'x'.repeat(10_000));
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('INVALID_CREDENTIALS');
    });
  });

  describe('being signed in', () => {
    it('refuses a request with no session, or a forged one', async () => {
      await request(server()).get('/auth/session').expect(401, {
        statusCode: 401,
        code: 'UNAUTHENTICATED',
        message: 'Please sign in.',
      });
      await request(server())
        .get('/auth/session')
        .set('Cookie', `${SESSION_COOKIE_NAME}=s%3Aforged.forged`)
        .expect(401);
    });

    it('restores who is signed in from the session', async () => {
      await createUser({ email: 'owner@example.test', isOwner: true });
      const browser = agent();
      await signIn(browser, 'owner@example.test').expect(200);
      const response = await browser.get('/auth/session').expect(200);
      expect(response.body.email).toBe('owner@example.test');
    });

    it('logout ends the session and removes it from the count', async () => {
      const user = await createUser({ email: 'owner@example.test', isOwner: true });
      const browser = agent();
      await signIn(browser, 'owner@example.test').expect(200);
      await browser.post('/auth/logout').expect(204);
      await browser.get('/auth/session').expect(401);
      expect(await t.store.countUserSessions(user._id.toHexString())).toBe(0);
    });
  });

  describe('permissions', () => {
    it('an internal owner holds every permission, staff only their role, and external owners none', async () => {
      const officerRole = await roles.create({
        code: RoleCode.MonitoringOfficer,
        name: 'Monitoring Officer',
        domain: OrganizationDomain.Internal,
        permissions: ['transaction.manage', 'monitoring.record'],
      });
      await createUser({ email: 'owner@example.test', isOwner: true });
      await createUser({ email: 'officer@example.test', _roleId: officerRole._id });
      await createUser({
        email: 'investee@example.test',
        _organizationId: investeeOrg._id,
        isOwner: true,
      });

      const owner = await signIn(agent(), 'owner@example.test').expect(200);
      const officer = await signIn(agent(), 'officer@example.test').expect(200);
      const investee = await signIn(agent(), 'investee@example.test').expect(200);

      expect(owner.body.permissions).toHaveLength(5);
      expect([...officer.body.permissions].sort()).toEqual([
        'monitoring.record',
        'transaction.manage',
      ]);
      expect(officer.body.roleName).toBe('Monitoring Officer');
      expect(investee.body.permissions).toEqual([]);
      expect(investee.body.organization.domain).toBe('INVESTEE');
    });

    it('a permission change shows only after the refresh interval, and the session id stays the same', async () => {
      const role = await roles.create({
        code: RoleCode.Reviewer,
        name: 'Reviewer',
        domain: OrganizationDomain.Internal,
        permissions: ['report.review'],
      });
      await createUser({ email: 'reviewer@example.test', _roleId: role._id });
      const browser = agent();
      const login = await signIn(browser, 'reviewer@example.test').expect(200);
      const cookieAtLogin = cookieValue(login);
      expect(login.body.permissions).toEqual(['report.review']);

      await roles.updateOne({ _id: role._id }, { permissions: ['report.review', 'alert.resolve'] });

      // Just inside the interval: the snapshot is still trusted.
      t.clock.advanceSeconds(PERMISSION_REFRESH_INTERVAL_SECONDS - 30);
      const before = await browser.get('/auth/session').expect(200);
      expect(before.body.permissions).toEqual(['report.review']);

      // Past the interval: recomputed from the database.
      t.clock.advanceSeconds(60);
      const after = await browser.get('/auth/session').expect(200);
      expect([...after.body.permissions].sort()).toEqual(['alert.resolve', 'report.review']);
      expect(cookieValue(after)).toBe(cookieAtLogin);
    });

    it('R48: a user deactivated in the database is signed out at the next refresh', async () => {
      const user = await createUser({ email: 'owner@example.test', isOwner: true });
      const browser = agent();
      await signIn(browser, 'owner@example.test').expect(200);

      await users.updateOne({ _id: user._id }, { status: UserStatus.Deactivated });
      t.clock.advanceSeconds(PERMISSION_REFRESH_INTERVAL_SECONDS + 1);

      const response = await browser.get('/auth/session');
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('SESSION_ENDED');
      expect(await t.store.countUserSessions(user._id.toHexString())).toBe(0);
    });
  });

  describe('the session limit', () => {
    it('a sign-in beyond the limit ends the oldest session with the signed-in-elsewhere code', async () => {
      const user = await createUser({ email: 'owner@example.test', isOwner: true });
      const devices = Array.from({ length: MAX_SESSIONS_PER_USER }, () => agent());
      for (const device of devices) await signIn(device, 'owner@example.test').expect(200);
      expect(await t.store.countUserSessions(user._id.toHexString())).toBe(MAX_SESSIONS_PER_USER);

      const newest = agent();
      await signIn(newest, 'owner@example.test').expect(200);

      const ended = await devices[0].get('/auth/session');
      expect(ended.status).toBe(401);
      expect(ended.body.code).toBe('SESSION_SIGNED_IN_ELSEWHERE');
      expect((ended.headers['set-cookie'] as unknown as string[]).join()).toContain(
        `${SESSION_COOKIE_NAME}=;`,
      );
      for (const device of [...devices.slice(1), newest]) {
        await device.get('/auth/session').expect(200);
      }
      expect(await t.store.countUserSessions(user._id.toHexString())).toBe(MAX_SESSIONS_PER_USER);
    });

    it('the browser that was signed out can sign in again straight away', async () => {
      await createUser({ email: 'owner@example.test', isOwner: true });
      const devices = Array.from({ length: MAX_SESSIONS_PER_USER + 1 }, () => agent());
      for (const device of devices) await signIn(device, 'owner@example.test').expect(200);

      await devices[0].get('/auth/session').expect(401);
      await signIn(devices[0], 'owner@example.test').expect(200);
      await devices[0].get('/auth/session').expect(200);
    });

    it('R47: ending a user sessions (deactivation) signs every device out at once', async () => {
      const user = await createUser({ email: 'owner@example.test', isOwner: true });
      const first = agent();
      const second = agent();
      await signIn(first, 'owner@example.test').expect(200);
      await signIn(second, 'owner@example.test').expect(200);

      await t.store.endUserSessions(user._id.toHexString(), SessionEndReason.Deactivated);

      for (const device of [first, second]) {
        const response = await device.get('/auth/session');
        expect(response.status).toBe(401);
        expect(response.body.code).toBe('SESSION_ENDED');
      }
    });
  });
});

function cookieValue(response: request.Response): string | undefined {
  const cookies = (response.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  const entry = cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  return entry?.split(';')[0];
}
