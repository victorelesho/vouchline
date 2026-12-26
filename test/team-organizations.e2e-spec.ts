import { ModulesContainer } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { INTERNAL_OWNER_ONLY_KEY } from '../src/auth/access/internal-owner-only.decorator.js';
import { INTERNAL_STAFF_ONLY_KEY } from '../src/auth/access/internal-staff-only.decorator.js';
import { PORTAL_DOMAIN_KEY } from '../src/auth/access/portal-only.decorator.js';
import { PERMISSION_REFRESH_INTERVAL_SECONDS } from '../src/auth/auth.constants.js';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { ActivityService } from '../src/domains/activity/activity.service.js';
import { ActivityAction } from '../src/entities/domains/activity/activity-action.enum.js';
import {
  ActivityRecord,
  type ActivityRecordDocument,
} from '../src/entities/domains/activity/activity-record.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../src/entities/domains/organizations/organization.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { SEEDED_ROLES } from '../src/entities/domains/roles/seeded-roles.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import {
  OneTimeCode,
  type OneTimeCodeDocument,
} from '../src/entities/otp/one-time-code.schema.js';
import { PERMISSION_REGISTRY } from '../src/entities/permissions/permission-registry.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';
import { linkFrom } from './helpers/mail-outbox.js';

const PASSWORD = 'the-first-password-123';
const OWNER_EMAIL = 'owner@vouchline.test';
const STAFF_EMAIL = 'staff@vouchline.test';
const INVESTOR_OWNER_EMAIL = 'owner@investor.test';
const NOT_FOUND = { statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Not found.' };

describe('team and organization management (R50 to R56)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let roles: Model<RoleDocument>;
  let codes: Model<OneTimeCodeDocument>;
  let activity: Model<ActivityRecordDocument>;
  let passwordHash: string;
  let vouchline: OrganizationDocument;
  let investorOrg: OrganizationDocument;
  let investorOwner: UserDocument;
  let staff: UserDocument;

  const agent = () => t.webAgent();
  const signIn = (browser: ReturnType<typeof agent>, email: string) =>
    browser.post('/auth/login').send({ email, password: PASSWORD });
  const asOwner = async () => {
    const browser = agent();
    await signIn(browser, OWNER_EMAIL).expect(200);
    return browser;
  };

  const memberBody = (overrides: Record<string, unknown> = {}) => ({
    firstName: 'Ben',
    lastName: 'Okafor',
    email: 'ben@example.test',
    phoneNumber: '+234 801 234 5678',
    roleCode: RoleCode.MonitoringOfficer,
    ...overrides,
  });
  const organizationBody = (overrides: Record<string, unknown> = {}) => ({
    name: 'Alpha Commodities',
    domain: OrganizationDomain.Investee,
    owner: {
      firstName: 'Ada',
      lastName: 'Eze',
      email: 'ada@alpha.test',
      phoneNumber: '08012345678',
    },
    ...overrides,
  });

  /** What the web page does: reads the emailed link and sends the email, code and a password. */
  async function acceptFromEmail(email: string, password = PASSWORD) {
    const message = await t.outbox.waitFor(email, 'invitation');
    const link = linkFrom(message);
    return agent()
      .post('/auth/invitation/accept')
      .send({ email: link.email, code: link.code, password });
  }

  /** Invites a team member as the owner and has them accept, so they can sign in. */
  async function activeMember(email: string, roleCode: RoleCode = RoleCode.MonitoringOfficer) {
    const owner = await asOwner();
    const created = await owner.post('/team/members').send(memberBody({ email, roleCode })).expect(201);
    await acceptFromEmail(email).then((response) => expect(response.status).toBe(204));
    return created.body.member._id as string;
  }

  /** Everything in the history about a person: what was done to them and what they did. */
  const actionsFor = async (userId: string | Types.ObjectId) => {
    const id = new Types.ObjectId(userId);
    const records = await activity
      .find({ $or: [{ _targetUserId: id }, { _userId: id }] })
      .sort({ _id: 1 })
      .lean();
    return records.map((record) => record.action);
  };

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    roles = t.moduleRef.get(getModelToken(Role.name));
    codes = t.moduleRef.get(getModelToken(OneTimeCode.name));
    activity = t.moduleRef.get(getModelToken(ActivityRecord.name));
    passwordHash = await t.moduleRef.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    await Promise.all([users.init(), organizations.init(), roles.init(), codes.init(), activity.init()]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await t.deleteOwnKeys();
    t.outbox.clear();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all([
      users.deleteMany({}),
      organizations.deleteMany({}),
      roles.deleteMany({}),
      codes.deleteMany({}),
    ]);
    await roles.create(SEEDED_ROLES.map((role) => ({ ...role })));
    const reviewer = (await roles.findOne({ code: RoleCode.Reviewer }))!;
    vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    investorOrg = await organizations.create({ name: 'Existing Investor', domain: OrganizationDomain.Investor });
    const person = { lastName: 'Person', phoneNumber: '0000000000', passwordHash, status: UserStatus.Active };
    await users.create({ ...person, firstName: 'Olu', email: OWNER_EMAIL, _organizationId: vouchline._id, isOwner: true });
    staff = await users.create({
      ...person,
      firstName: 'Sam',
      email: STAFF_EMAIL,
      _organizationId: vouchline._id,
      _roleId: reviewer._id,
    });
    investorOwner = await users.create({
      ...person,
      firstName: 'Ife',
      email: INVESTOR_OWNER_EMAIL,
      _organizationId: investorOrg._id,
      isOwner: true,
    });
  });

  describe('owner-only access (R50, R53, R56)', () => {
    const someId = new Types.ObjectId().toHexString();
    const OWNER_ROUTES: [method: 'get' | 'post' | 'patch', path: string][] = [
      ['get', '/team'],
      ['get', '/team/roles'],
      ['post', '/team/members'],
      ['post', `/team/members/${someId}/invitation/resend`],
      ['post', `/team/members/${someId}/invitation/cancel`],
      ['patch', `/team/members/${someId}/role`],
      ['post', `/team/members/${someId}/deactivate`],
      ['post', `/team/members/${someId}/reactivate`],
      ['post', '/organizations'],
      ['get', '/organizations'],
      ['get', `/organizations/${someId}`],
      ['post', `/organizations/${someId}/owner`],
      ['post', `/organizations/${someId}/owner/invitation/resend`],
      ['post', `/organizations/${someId}/owner/invitation/cancel`],
      ['post', `/organizations/${someId}/owner/deactivate`],
      ['post', `/organizations/${someId}/owner/reactivate`],
      ['get', '/activity'],
    ];

    it('a request with no session is refused on every owner route', async () => {
      for (const [method, path] of OWNER_ROUTES) {
        const response = await agent()[method](path).send({});
        expect(response.status, `${method} ${path}`).toBe(401);
        expect(response.body.code).toBe('UNAUTHENTICATED');
      }
    });

    it('a staff member holding every permission is refused on every owner route', async () => {
      // Owner-only actions are never permissions, so even every permission does not open them.
      const reviewer = (await roles.findOne({ code: RoleCode.Reviewer }))!;
      await roles.updateOne({ _id: reviewer._id }, { permissions: Object.keys(PERMISSION_REGISTRY) });
      const browser = agent();
      const login = await signIn(browser, STAFF_EMAIL).expect(200);
      expect(login.body.permissions).toHaveLength(Object.keys(PERMISSION_REGISTRY).length);

      for (const [method, path] of OWNER_ROUTES) {
        const response = await browser[method](path).send({});
        expect(response.status, `${method} ${path}`).toBe(403);
        expect(response.body.code).toBe('FORBIDDEN');
      }
    });

    it('the owner of an investor organization is refused on every owner route', async () => {
      const browser = agent();
      await signIn(browser, INVESTOR_OWNER_EMAIL).expect(200);
      for (const [method, path] of OWNER_ROUTES) {
        const response = await browser[method](path).send({});
        expect(response.status, `${method} ${path}`).toBe(403);
        expect(response.body.code).toBe('FORBIDDEN');
      }
    });

    it('the Vouchline owner is let in (the request is judged on its content, not refused)', async () => {
      const owner = await asOwner();
      for (const [method, path] of OWNER_ROUTES) {
        const response = await owner[method](path).send({});
        expect([401, 403], `${method} ${path}`).not.toContain(response.status);
      }
    });

    it('every controller except sign-in and account ones is owner-only or staff-only, so a new route cannot be forgotten', () => {
      const container = t.moduleRef.get(ModulesContainer, { strict: false });
      const controllers = [...container.values()]
        .flatMap((module) => [...module.controllers.values()])
        .map((wrapper) => wrapper.metatype)
        .filter((metatype): metatype is NonNullable<typeof metatype> => Boolean(metatype));
      const names = controllers.map((controller) => controller.name);
      expect(names).toEqual(
        expect.arrayContaining(['TeamController', 'OrganizationsController', 'ActivityController']),
      );
      const open = new Set(['AuthController', 'AccountController', 'ClientReportsController']);
      for (const controller of controllers) {
        if (open.has(controller.name)) continue;
        // Owner-only, open to Vouchline staff with writes behind a permission, or a portal for one
        // organization type (see transactions.e2e-spec.ts and access.e2e-spec.ts).
        const marked =
          Reflect.getMetadata(INTERNAL_OWNER_ONLY_KEY, controller) === true ||
          Reflect.getMetadata(INTERNAL_STAFF_ONLY_KEY, controller) === true ||
          Reflect.getMetadata(PORTAL_DOMAIN_KEY, controller) !== undefined;
        expect(marked, controller.name).toBe(true);
      }
    });
  });

  describe('the team list and roles', () => {
    it('lists the team with the owner first, roles named, and never a secret', async () => {
      const owner = await asOwner();
      const response = await owner.get('/team').expect(200);

      expect(response.body.total).toBe(2);
      expect(response.body.items.map((m: { email: string }) => m.email)).toEqual([OWNER_EMAIL, STAFF_EMAIL]);
      expect(response.body.items[0]).toMatchObject({ isOwner: true, status: 'ACTIVE', firstName: 'Olu' });
      expect(response.body.items[1]).toMatchObject({ roleCode: 'REVIEWER', roleName: 'Reviewer' });
      const text = JSON.stringify(response.body);
      expect(text).not.toContain('passwordHash');
      expect(text).not.toContain('argon2');
      // Investor users are never in the Vouchline team.
      expect(text).not.toContain(INVESTOR_OWNER_EMAIL);
    });

    it('finds team members by typed text and sorts by the allowed columns only', async () => {
      const owner = await asOwner();
      const emails = (body: { items: { email: string }[] }) => body.items.map((member) => member.email);
      expect(emails((await owner.get('/team?search=sam').expect(200)).body)).toEqual([STAFF_EMAIL]);
      expect(emails((await owner.get('/team?search=vouchline.test').expect(200)).body)).toEqual([OWNER_EMAIL, STAFF_EMAIL]);
      expect((await owner.get('/team?search=.*').expect(200)).body.total).toBe(0);
      expect(emails((await owner.get('/team?sortBy=email&sortDirection=desc').expect(200)).body)).toEqual([STAFF_EMAIL, OWNER_EMAIL]);
      expect((await owner.get('/team?sortBy=passwordHash')).status).toBe(400);
      // Operator-shaped parameters are not read at all, so they change nothing.
      for (const query of ['sortBy[$ne]=x', 'search[$ne]=x']) {
        expect((await owner.get(`/team?${query}`).expect(200)).body.total, query).toBe(2);
      }
    });

    it('pages with skip and limit and reports the total', async () => {
      const owner = await asOwner();
      for (const n of [1, 2, 3]) {
        await owner.post('/team/members').send(memberBody({ email: `m${n}@example.test` })).expect(201);
      }
      const first = await owner.get('/team?limit=2').expect(200);
      const second = await owner.get('/team?limit=2&skip=2').expect(200);
      const third = await owner.get('/team?limit=2&skip=4').expect(200);

      expect([first.body.total, second.body.total, third.body.total]).toEqual([5, 5, 5]);
      const emails = [...first.body.items, ...second.body.items, ...third.body.items].map(
        (m: { email: string }) => m.email,
      );
      expect(emails).toHaveLength(5);
      expect(new Set(emails).size).toBe(5);
    });

    it('filters by status', async () => {
      const owner = await asOwner();
      await owner.post('/team/members').send(memberBody()).expect(201);
      const invited = await owner.get('/team?status=INVITED').expect(200);
      expect(invited.body.items.map((m: { email: string }) => m.email)).toEqual(['ben@example.test']);
    });

    it('refuses bad paging and filters instead of guessing or passing them to the database', async () => {
      const owner = await asOwner();
      for (const query of ['limit=0', 'limit=101', 'limit=abc', 'skip=-1', 'skip=1.5', 'status=BOGUS']) {
        const response = await owner.get(`/team?${query}`);
        expect(response.status, query).toBe(400);
      }
    });

    it('operator syntax in the query string is never turned into a database operator', async () => {
      // Express reads `status[$ne]` as a plain, unknown key, which is dropped. If it
      // had become { $ne: 'ACTIVE' } it would have hidden the active people.
      const owner = await asOwner();
      const everyone = (await owner.get('/team').expect(200)).body;
      for (const query of ['status[$ne]=ACTIVE', 'status[$in][]=INVITED', 'skip[$gt]=0', 'limit[]=1', '$where=1']) {
        const response = await owner.get(`/team?${query}`);
        expect(response.status, query).toBe(200);
        expect(response.body.total, query).toBe(everyone.total);
        expect(response.body.items, query).toEqual(everyone.items);
      }
    });

    it('lists the roles with what each one allows, in words', async () => {
      const owner = await asOwner();
      const response = await owner.get('/team/roles').expect(200);
      expect(response.body.map((r: { code: string }) => r.code).sort()).toEqual(['MONITORING_OFFICER', 'REVIEWER']);
      const officer = response.body.find((r: { code: string }) => r.code === 'MONITORING_OFFICER');
      expect(officer.permissions.map((p: { permission: string }) => p.permission).sort()).toEqual([
        'monitoring.record',
        'transaction.manage',
      ]);
      expect(officer.permissions[0].description.length).toBeGreaterThan(10);
    });
  });

  describe('inviting a team member (R50, R51, R52)', () => {
    it('R50: creates an invited member with their role, emails a link, and the member can accept and sign in', async () => {
      const owner = await asOwner();
      const response = await owner
        .post('/team/members')
        .send(memberBody({ email: 'Ben@Example.test', middleName: 'Chike' }))
        .expect(201);

      expect(response.body.invitationEmailSent).toBe(true);
      expect(response.body.member).toMatchObject({
        firstName: 'Ben',
        middleName: 'Chike',
        lastName: 'Okafor',
        email: 'ben@example.test',
        status: 'INVITED',
        isOwner: false,
        roleCode: 'MONITORING_OFFICER',
        _organizationId: vouchline._id.toHexString(),
      });
      expect(JSON.stringify(response.body)).not.toMatch(/"code"|codeHash|passwordHash|argon2/i);

      const message = await t.outbox.waitFor('ben@example.test', 'invitation');
      const link = linkFrom(message);
      expect(link).toMatchObject({ path: '/accept-invitation', search: '', email: 'ben@example.test' });
      expect(link.code).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);

      await agent()
        .post('/auth/invitation/accept')
        .send({ email: link.email, code: link.code, password: PASSWORD })
        .expect(204);
      const signedIn = await signIn(agent(), 'ben@example.test').expect(200);
      expect(signedIn.body.roleName).toBe('Monitoring Officer');
      expect([...signedIn.body.permissions].sort()).toEqual(['monitoring.record', 'transaction.manage']);
      expect(signedIn.body.isOwner).toBe(false);
    });

    it('R42: the invitation is recorded against the owner and the new member', async () => {
      const owner = await asOwner();
      const created = await owner.post('/team/members').send(memberBody()).expect(201);
      const records = await activity.find({ action: ActivityAction.UserInvited }).lean();
      expect(records).toHaveLength(1);
      expect(records[0]._targetUserId!.toHexString()).toBe(created.body.member._id);
      expect(records[0]._targetOrganizationId!.toHexString()).toBe(vouchline._id.toHexString());
    });

    it('fields that must not be chosen by the caller are ignored: owner flag, status, organization', async () => {
      const owner = await asOwner();
      const created = await owner
        .post('/team/members')
        .send(
          memberBody({
            isOwner: true,
            status: 'ACTIVE',
            _organizationId: investorOrg._id.toHexString(),
            passwordHash: 'x',
          }),
        )
        .expect(201);
      const stored = await users.findById(created.body.member._id).select('+passwordHash');
      expect(stored).toMatchObject({ isOwner: false, status: UserStatus.Invited });
      expect(stored!._organizationId.toHexString()).toBe(vouchline._id.toHexString());
      expect(stored!.passwordHash).toBeUndefined();
    });

    it('R43: an email that is already registered is refused, whatever its case', async () => {
      const owner = await asOwner();
      for (const email of [OWNER_EMAIL, INVESTOR_OWNER_EMAIL.toUpperCase()]) {
        const response = await owner.post('/team/members').send(memberBody({ email }));
        expect(response.status, email).toBe(409);
        expect(response.body.code).toBe('EMAIL_ALREADY_REGISTERED');
      }
      expect(await users.countDocuments({})).toBe(3);
    });

    it('two invitations for one email at once: exactly one is created', async () => {
      const owner = await asOwner();
      const results = await Promise.all([
        owner.post('/team/members').send(memberBody()),
        owner.post('/team/members').send(memberBody()),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await users.countDocuments({ email: 'ben@example.test' })).toBe(1);
      expect(await codes.countDocuments({ isActive: true })).toBe(1);
    });

    it('refuses bad bodies without creating anything', async () => {
      const owner = await asOwner();
      const bad: unknown[] = [
        memberBody({ roleCode: 'OWNER' }),
        memberBody({ roleCode: undefined }),
        memberBody({ firstName: '   ' }),
        memberBody({ lastName: '' }),
        memberBody({ email: 'not-an-email' }),
        memberBody({ phoneNumber: 'call me' }),
        memberBody({ phoneNumber: '1'.repeat(40) }),
        memberBody({ firstName: { $ne: null } }),
        memberBody({ email: ['a@b.test'] }),
        memberBody({ firstName: 'x'.repeat(101) }),
        [],
        'text',
      ];
      for (const body of bad) {
        const response = await owner.post('/team/members').send(body as object);
        expect(response.status, JSON.stringify(body)).toBe(400);
      }
      expect(await users.countDocuments({})).toBe(3);
    });

    it('if the email cannot be sent the member is still saved and can be sent the invitation again (R52)', async () => {
      const owner = await asOwner();
      t.outbox.failing = true;
      const created = await owner.post('/team/members').send(memberBody()).expect(201);
      expect(created.body.invitationEmailSent).toBe(false);
      expect(created.body.member.status).toBe('INVITED');

      t.outbox.failing = false;
      const resent = await owner
        .post(`/team/members/${created.body.member._id}/invitation/resend`)
        .expect(200);
      expect(resent.body.invitationEmailSent).toBe(true);
      await acceptFromEmail('ben@example.test').then((response) => expect(response.status).toBe(204));
    });

    it('R42: the invitation and its person are saved together or not at all', async () => {
      const owner = await asOwner();
      const service = t.moduleRef.get(ActivityService, { strict: false });
      vi.spyOn(service, 'record').mockRejectedValueOnce(new Error('database unavailable'));

      const response = await owner.post('/team/members').send(memberBody());

      expect(response.status).toBe(500);
      expect(await users.countDocuments({ email: 'ben@example.test' })).toBe(0);
      expect(await codes.countDocuments({})).toBe(0);
      expect(t.outbox.to('ben@example.test')).toEqual([]);
      await owner.post('/team/members').send(memberBody()).expect(201);
    });
  });

  describe('resending and cancelling an invitation (R52)', () => {
    it('resend gives a new link and code, and the earlier code stops working', async () => {
      const owner = await asOwner();
      const created = await owner.post('/team/members').send(memberBody()).expect(201);
      const first = linkFrom(await t.outbox.waitFor('ben@example.test', 'invitation'));
      t.outbox.clear();

      await owner.post(`/team/members/${created.body.member._id}/invitation/resend`).expect(200, {
        invitationEmailSent: true,
      });
      const second = linkFrom(await t.outbox.waitFor('ben@example.test', 'invitation'));
      expect(second.code).not.toBe(first.code);

      await agent()
        .post('/auth/invitation/accept')
        .send({ email: first.email, code: first.code, password: PASSWORD })
        .expect(400);
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: second.email, code: second.code, password: PASSWORD })
        .expect(204);
      expect(await actionsFor(created.body.member._id)).toEqual([
        ActivityAction.UserInvited,
        ActivityAction.InvitationResent,
        ActivityAction.InvitationAccepted,
      ]);
    });

    it('resend is only for someone who has not accepted', async () => {
      const owner = await asOwner();
      const response = await owner.post(`/team/members/${staff._id.toHexString()}/invitation/resend`);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('INVALID_STATE');
      expect(t.outbox.to(STAFF_EMAIL)).toEqual([]);
    });

    it('cancel removes the person and their codes, the old link stops working, and the email can be used again', async () => {
      const owner = await asOwner();
      const created = await owner.post('/team/members').send(memberBody()).expect(201);
      const link = linkFrom(await t.outbox.waitFor('ben@example.test', 'invitation'));

      await owner.post(`/team/members/${created.body.member._id}/invitation/cancel`).expect(204);

      expect(await users.countDocuments({ email: 'ben@example.test' })).toBe(0);
      expect(await codes.countDocuments({})).toBe(0);
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: link.email, code: link.code, password: PASSWORD })
        .expect(400);
      expect((await owner.get('/team').expect(200)).body.total).toBe(2);
      await owner.post('/team/members').send(memberBody()).expect(201);
    });

    it('R42: a cancelled invitation stays in the history, with no person to show', async () => {
      const owner = await asOwner();
      const created = await owner.post('/team/members').send(memberBody()).expect(201);
      await owner.post(`/team/members/${created.body.member._id}/invitation/cancel`).expect(204);

      expect(await actionsFor(created.body.member._id)).toEqual([
        ActivityAction.UserInvited,
        ActivityAction.InvitationCancelled,
      ]);
      const view = await owner.get('/activity?action=INVITATION_CANCELLED').expect(200);
      expect(view.body.items).toHaveLength(1);
      expect(view.body.items[0]).toMatchObject({ action: 'INVITATION_CANCELLED', target: null });
      expect(view.body.items[0].actor).toMatchObject({ firstName: 'Olu' });
    });

    it('cancel never removes someone who has accepted', async () => {
      const memberId = await activeMember('ben@example.test');
      const owner = await asOwner();
      const response = await owner.post(`/team/members/${memberId}/invitation/cancel`);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('INVALID_STATE');
      expect(await users.countDocuments({ email: 'ben@example.test', status: UserStatus.Active })).toBe(1);
    });

    it('cancelling and accepting at the same moment: exactly one of them wins', async () => {
      const owner = await asOwner();
      const created = await owner.post('/team/members').send(memberBody()).expect(201);
      const link = linkFrom(await t.outbox.waitFor('ben@example.test', 'invitation'));

      const [accepted, cancelled] = await Promise.all([
        agent().post('/auth/invitation/accept').send({ email: link.email, code: link.code, password: PASSWORD }),
        owner.post(`/team/members/${created.body.member._id}/invitation/cancel`),
      ]);

      expect([accepted.status === 204, cancelled.status === 204].filter(Boolean)).toHaveLength(1);
      const stored = await users.findById(created.body.member._id);
      if (accepted.status === 204) expect(stored!.status).toBe(UserStatus.Active);
      else expect(stored).toBeNull();
    });
  });

  describe('changing a role (R53, R55)', () => {
    it('R53: takes effect at the next permission refresh, with no new invitation and the same session', async () => {
      const memberId = await activeMember('ben@example.test', RoleCode.MonitoringOfficer);
      const device = agent();
      const login = await signIn(device, 'ben@example.test').expect(200);
      expect([...login.body.permissions].sort()).toEqual(['monitoring.record', 'transaction.manage']);
      const cookieBefore = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

      const owner = await asOwner();
      const changed = await owner
        .patch(`/team/members/${memberId}/role`)
        .send({ roleCode: RoleCode.Reviewer })
        .expect(200);
      expect(changed.body).toMatchObject({ roleCode: 'REVIEWER', roleName: 'Reviewer', status: 'ACTIVE' });

      t.clock.advanceSeconds(PERMISSION_REFRESH_INTERVAL_SECONDS + 1);
      const after = await device.get('/auth/session').expect(200);
      expect([...after.body.permissions].sort()).toEqual(['alert.resolve', 'repayment.manage', 'report.review']);
      expect(after.body.roleName).toBe('Reviewer');
      const cookieAfter = (after.headers['set-cookie'] as unknown as string[] | undefined)?.[0]?.split(';')[0];
      if (cookieAfter) expect(cookieAfter).toBe(cookieBefore);
      expect(await actionsFor(memberId)).toContain(ActivityAction.RoleChanged);
    });

    it('choosing the role they already have changes nothing and records nothing', async () => {
      const memberId = await activeMember('ben@example.test', RoleCode.Reviewer);
      const owner = await asOwner();
      const before = await activity.countDocuments({ action: ActivityAction.RoleChanged });
      await owner.patch(`/team/members/${memberId}/role`).send({ roleCode: RoleCode.Reviewer }).expect(200);
      expect(await activity.countDocuments({ action: ActivityAction.RoleChanged })).toBe(before);
    });

    it('R55: the owner account cannot be demoted or given a role', async () => {
      const owner = await asOwner();
      const ownerId = (await users.findOne({ email: OWNER_EMAIL }))!._id.toHexString();
      const response = await owner.patch(`/team/members/${ownerId}/role`).send({ roleCode: RoleCode.Reviewer });
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('OWNER_ACCOUNT_PROTECTED');
      expect((await users.findOne({ email: OWNER_EMAIL }))!._roleId).toBeUndefined();
    });

    it('refuses an unknown role or a missing body', async () => {
      const owner = await asOwner();
      for (const body of [{ roleCode: 'OWNER' }, {}, { roleCode: { $ne: null } }]) {
        const response = await owner.patch(`/team/members/${staff._id.toHexString()}/role`).send(body);
        expect(response.status, JSON.stringify(body)).toBe(400);
      }
    });
  });

  describe('deactivating and reactivating (R47, R48, R53, R54, R55)', () => {
    it('R54: deactivation ends every session at once and stops sign-in and reset, and the name stays', async () => {
      const memberId = await activeMember('ben@example.test');
      const phone = agent();
      const laptop = agent();
      await signIn(phone, 'ben@example.test').expect(200);
      await signIn(laptop, 'ben@example.test').expect(200);
      const owner = await asOwner();

      await owner.post(`/team/members/${memberId}/deactivate`).expect(204);

      for (const device of [phone, laptop]) {
        const response = await device.get('/auth/session');
        expect(response.status).toBe(401);
        expect(response.body.code).toBe('SESSION_ENDED');
      }
      await signIn(agent(), 'ben@example.test').expect(401);
      t.outbox.clear();
      await agent().post('/auth/password/forgot').send({ email: 'ben@example.test' }).expect(202);
      await agent().post('/auth/password/forgot').send({ email: STAFF_EMAIL }).expect(202);
      await t.outbox.waitFor(STAFF_EMAIL, 'reset code');
      expect(t.outbox.to('ben@example.test')).toEqual([]);

      const list = await owner.get('/team?status=DEACTIVATED').expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0]).toMatchObject({ firstName: 'Ben', lastName: 'Okafor', status: 'DEACTIVATED' });
    });

    it('R53: reactivation lets them sign in again with the password they had', async () => {
      const memberId = await activeMember('ben@example.test');
      const owner = await asOwner();
      await owner.post(`/team/members/${memberId}/deactivate`).expect(204);
      await owner.post(`/team/members/${memberId}/reactivate`).expect(204);

      await signIn(agent(), 'ben@example.test').expect(200);
      expect(await actionsFor(memberId)).toEqual(
        expect.arrayContaining([ActivityAction.UserDeactivated, ActivityAction.UserReactivated]),
      );
    });

    it('R55: the owner account cannot be deactivated', async () => {
      const owner = await asOwner();
      const ownerId = (await users.findOne({ email: OWNER_EMAIL }))!._id.toHexString();
      const response = await owner.post(`/team/members/${ownerId}/deactivate`);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('OWNER_ACCOUNT_PROTECTED');
      await owner.get('/auth/session').expect(200);
    });

    it('only an active member can be deactivated, and only a deactivated one reactivated', async () => {
      const owner = await asOwner();
      const invited = await owner.post('/team/members').send(memberBody()).expect(201);
      const id = invited.body.member._id;
      for (const path of [`/team/members/${id}/deactivate`, `/team/members/${id}/reactivate`]) {
        const response = await owner.post(path);
        expect(response.status, path).toBe(409);
        expect(response.body.code).toBe('INVALID_STATE');
      }
      const active = staff._id.toHexString();
      await owner.post(`/team/members/${active}/reactivate`).expect(409);
    });

    it('two deactivations at once: one succeeds, one is refused, and one record is written', async () => {
      const memberId = await activeMember('ben@example.test');
      const owner = await asOwner();
      const results = await Promise.all([
        owner.post(`/team/members/${memberId}/deactivate`),
        owner.post(`/team/members/${memberId}/deactivate`),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
      expect(await activity.countDocuments({ action: ActivityAction.UserDeactivated })).toBe(1);
    });
  });

  describe('data scoping: other organizations behave as if they do not exist (R6)', () => {
    it('a team route given a user of another organization, a random id, or junk answers identically and changes nothing', async () => {
      const owner = await asOwner();
      const targets = [investorOwner._id.toHexString(), new Types.ObjectId().toHexString(), 'not-an-id', '123'];
      const attempts: Array<[method: 'post' | 'patch', suffix: string]> = [
        ['post', 'deactivate'],
        ['post', 'reactivate'],
        ['post', 'invitation/resend'],
        ['post', 'invitation/cancel'],
        ['patch', 'role'],
      ];
      for (const id of targets) {
        for (const [method, suffix] of attempts) {
          const response = await owner[method](`/team/members/${id}/${suffix}`).send({ roleCode: RoleCode.Reviewer });
          expect(response.status, `${method} ${id} ${suffix}`).toBe(404);
          expect(response.body).toEqual(NOT_FOUND);
        }
      }
      const stored = await users.findById(investorOwner._id);
      expect(stored!.status).toBe(UserStatus.Active);
      await signIn(agent(), INVESTOR_OWNER_EMAIL).expect(200);
    });

    it('the Vouchline organization itself is not reachable through the organization routes', async () => {
      const owner = await asOwner();
      for (const path of [
        `/organizations/${vouchline._id.toHexString()}`,
        `/organizations/${vouchline._id.toHexString()}/owner/deactivate`,
      ]) {
        const response = path.endsWith('deactivate') ? await owner.post(path) : await owner.get(path);
        expect(response.status, path).toBe(404);
        expect(response.body).toEqual(NOT_FOUND);
      }
      const ownerStored = await users.findOne({ email: OWNER_EMAIL });
      expect(ownerStored!.status).toBe(UserStatus.Active);
    });
  });

  describe('creating an organization (R56)', () => {
    it('creates the organization and its invited owner, emails the owner, and they can accept and sign in to their portal', async () => {
      const owner = await asOwner();
      const created = await owner.post('/organizations').send(organizationBody()).expect(201);

      expect(created.body.invitationEmailSent).toBe(true);
      expect(created.body.organization).toMatchObject({
        name: 'Alpha Commodities',
        domain: 'INVESTEE',
        status: 'ACTIVE',
        owner: { email: 'ada@alpha.test', status: 'INVITED', isOwner: true, firstName: 'Ada' },
      });
      expect(created.body.organization.owner._organizationId).toBe(created.body.organization._id);
      expect((await t.outbox.waitFor('ada@alpha.test', 'invitation')).subject).toContain('invitation');

      await acceptFromEmail('ada@alpha.test').then((response) => expect(response.status).toBe(204));
      const signedIn = await signIn(agent(), 'ada@alpha.test').expect(200);
      expect(signedIn.body).toMatchObject({
        isOwner: true,
        permissions: [],
        organization: { name: 'Alpha Commodities', domain: 'INVESTEE' },
      });
      // An owner of an investee organization still cannot reach owner-only routes.
      await agent().get('/team').expect(401);
    });

    it('R42: records the organization and the invitation', async () => {
      const owner = await asOwner();
      const created = await owner.post('/organizations').send(organizationBody()).expect(201);
      const organizationId = new Types.ObjectId(created.body.organization._id);
      const records = await activity.find({ _targetOrganizationId: organizationId }).sort({ _id: 1 }).lean();
      expect(records.map((r) => r.action)).toEqual([
        ActivityAction.OrganizationCreated,
        ActivityAction.UserInvited,
      ]);
    });

    it('the organization and its owner are created together or not at all', async () => {
      const owner = await asOwner();
      // The owner email is taken, so the whole request fails and no organization is left behind.
      const taken = await owner
        .post('/organizations')
        .send(organizationBody({ owner: { ...organizationBody().owner, email: STAFF_EMAIL } }));
      expect(taken.status).toBe(409);
      expect(taken.body.code).toBe('EMAIL_ALREADY_REGISTERED');
      expect(await organizations.countDocuments({ name: 'Alpha Commodities' })).toBe(0);

      // The name is taken (whatever its case), so no owner is left behind.
      const duplicate = await owner.post('/organizations').send(organizationBody({ name: 'EXISTING investor' }));
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.code).toBe('ORGANIZATION_NAME_TAKEN');
      expect(await users.countDocuments({ email: 'ada@alpha.test' })).toBe(0);
      expect(await codes.countDocuments({})).toBe(0);
    });

    it('a failure while writing the history leaves nothing behind', async () => {
      const owner = await asOwner();
      const service = t.moduleRef.get(ActivityService, { strict: false });
      vi.spyOn(service, 'record').mockRejectedValueOnce(new Error('database unavailable'));
      const response = await owner.post('/organizations').send(organizationBody());
      expect(response.status).toBe(500);
      expect(await organizations.countDocuments({ name: 'Alpha Commodities' })).toBe(0);
      expect(await users.countDocuments({ email: 'ada@alpha.test' })).toBe(0);
    });

    it('only investor and investee organizations can be created, and bad bodies are refused', async () => {
      const owner = await asOwner();
      const bad: unknown[] = [
        organizationBody({ domain: 'INTERNAL' }),
        organizationBody({ domain: 'OTHER' }),
        organizationBody({ name: '   ' }),
        organizationBody({ name: { $ne: null } }),
        organizationBody({ owner: 'ada' }),
        organizationBody({ owner: { ...organizationBody().owner, email: 'nope' } }),
        organizationBody({ owner: undefined }),
      ];
      for (const body of bad) {
        const response = await owner.post('/organizations').send(body as object);
        expect(response.status, JSON.stringify(body)).toBe(400);
      }
      expect(await organizations.countDocuments({})).toBe(2);
    });

    it('lists only investor and investee organizations, by name, with their owners, and filters', async () => {
      const owner = await asOwner();
      await owner.post('/organizations').send(organizationBody({ name: 'beta farms' })).expect(201);
      await owner
        .post('/organizations')
        .send(
          organizationBody({
            name: 'Zeta Capital',
            domain: OrganizationDomain.Investor,
            owner: { ...organizationBody().owner, email: 'zed@zeta.test' },
          }),
        )
        .expect(201);

      const all = await owner.get('/organizations').expect(200);
      expect(all.body.total).toBe(3);
      expect(all.body.items.map((o: { name: string }) => o.name)).toEqual([
        'beta farms',
        'Existing Investor',
        'Zeta Capital',
      ]);
      expect(all.body.items.find((o: { name: string }) => o.name === 'Existing Investor').owner.email).toBe(
        INVESTOR_OWNER_EMAIL,
      );
      expect(JSON.stringify(all.body)).not.toContain('Vouchline');

      const investors = await owner.get('/organizations?domain=INVESTOR').expect(200);
      expect(investors.body.total).toBe(2);
      const paged = await owner.get('/organizations?limit=1&skip=1').expect(200);
      expect(paged.body.items.map((o: { name: string }) => o.name)).toEqual(['Existing Investor']);
      for (const query of ['domain=INTERNAL', 'status=GONE', 'limit=0']) {
        expect((await owner.get(`/organizations?${query}`)).status, query).toBe(400);
      }
      const unfiltered = await owner.get('/organizations?status[$ne]=ACTIVE').expect(200);
      expect(unfiltered.body.total).toBe(3);

      const names = (body: { items: { name: string }[] }) => body.items.map((o) => o.name);
      expect(names((await owner.get('/organizations?search=zeta').expect(200)).body)).toEqual(['Zeta Capital']);
      expect((await owner.get('/organizations?search=.*').expect(200)).body.total).toBe(0);
      expect(names((await owner.get('/organizations?sortBy=name&sortDirection=desc').expect(200)).body)).toEqual(['Zeta Capital', 'Existing Investor', 'beta farms']);
      expect((await owner.get('/organizations?sortBy=owner')).status).toBe(400);
    });
  });

  describe('an organization owner account (R48, R52, R56)', () => {
    async function createOrganization() {
      const owner = await asOwner();
      const created = await owner.post('/organizations').send(organizationBody()).expect(201);
      return { owner, id: created.body.organization._id as string };
    }

    it('R56: while an owner account exists a second one cannot be invited', async () => {
      const { owner, id } = await createOrganization();
      const response = await owner
        .post(`/organizations/${id}/owner`)
        .send({ ...organizationBody().owner, email: 'other@alpha.test' });
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('INVALID_STATE');
      expect(await users.countDocuments({ _organizationId: new Types.ObjectId(id) })).toBe(1);
    });

    it('R56: a cancelled invitation can be replaced by a new person', async () => {
      const { owner, id } = await createOrganization();
      await owner.post(`/organizations/${id}/owner/invitation/cancel`).expect(204);
      expect((await owner.get(`/organizations/${id}`).expect(200)).body.owner).toBeNull();
      t.outbox.clear();

      const replaced = await owner
        .post(`/organizations/${id}/owner`)
        .send({ ...organizationBody().owner, firstName: 'Bola', email: 'bola@alpha.test' })
        .expect(201);
      expect(replaced.body.owner).toMatchObject({ firstName: 'Bola', isOwner: true, status: 'INVITED' });
      await acceptFromEmail('bola@alpha.test').then((response) => expect(response.status).toBe(204));
      expect((await owner.get(`/organizations/${id}`).expect(200)).body.owner).toMatchObject({
        email: 'bola@alpha.test',
        status: 'ACTIVE',
      });
    });

    it('R52: the owner invitation can be resent, and the earlier link stops working', async () => {
      const { owner, id } = await createOrganization();
      const first = linkFrom(await t.outbox.waitFor('ada@alpha.test', 'invitation'));
      t.outbox.clear();
      await owner.post(`/organizations/${id}/owner/invitation/resend`).expect(200, { invitationEmailSent: true });
      const second = linkFrom(await t.outbox.waitFor('ada@alpha.test', 'invitation'));
      expect(second.code).not.toBe(first.code);
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: first.email, code: first.code, password: PASSWORD })
        .expect(400);
    });

    it('R48, R56: an accepted owner account can be deactivated, which ends its sessions, and reactivated', async () => {
      const { owner, id } = await createOrganization();
      await acceptFromEmail('ada@alpha.test').then((response) => expect(response.status).toBe(204));
      const device = agent();
      await signIn(device, 'ada@alpha.test').expect(200);

      await owner.post(`/organizations/${id}/owner/deactivate`).expect(204);
      const ended = await device.get('/auth/session');
      expect(ended.status).toBe(401);
      expect(ended.body.code).toBe('SESSION_ENDED');
      await signIn(agent(), 'ada@alpha.test').expect(401);

      await owner.post(`/organizations/${id}/owner/reactivate`).expect(204);
      await signIn(agent(), 'ada@alpha.test').expect(200);
    });

    it('an owner invitation that was never accepted cannot be deactivated, and an unknown organization is not found', async () => {
      const { owner, id } = await createOrganization();
      const response = await owner.post(`/organizations/${id}/owner/deactivate`);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('INVALID_STATE');
      for (const bad of [new Types.ObjectId().toHexString(), 'nope']) {
        const missing = await owner.post(`/organizations/${bad}/owner/deactivate`);
        expect(missing.status).toBe(404);
        expect(missing.body).toEqual(NOT_FOUND);
      }
    });
  });

  describe('request hygiene', () => {
    it('owner routes refuse requests that do not come from the web app (CSRF)', async () => {
      const login = await signIn(agent(), OWNER_EMAIL).expect(200);
      const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
      // What a malicious page can do: the browser attaches the cookie, but the page cannot set our header.
      const forged = await request(t.app.getHttpServer())
        .post('/team/members')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie)
        .send(memberBody());
      expect(forged.status).toBe(403);
      expect(forged.body.code).toBe('CSRF_REJECTED');
      expect(await users.countDocuments({ email: 'ben@example.test' })).toBe(0);
    });
  });
});
