import { getModelToken } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_REFRESH_INTERVAL_SECONDS, SESSION_COOKIE_NAME } from '../src/auth/auth.constants.js';
import { OneTimeCodeService } from '../src/auth/codes/one-time-code.service.js';
import {
  INVITATION_CODE_LIFETIME_HOURS,
  MAX_CODE_ATTEMPTS,
  PASSWORD_RESET_CODE_LIFETIME_MINUTES,
} from '../src/auth/codes/one-time-code.constants.js';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { ActivityService } from '../src/domains/activity/activity.service.js';
import { ActivityAction } from '../src/entities/domains/activity/activity-action.enum.js';
import {
  ACTIVITY_HISTORY_IS_INSERT_ONLY,
  ActivityRecord,
  type ActivityRecordDocument,
} from '../src/entities/domains/activity/activity-record.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { OrganizationStatus } from '../src/entities/domains/organizations/organization-status.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../src/entities/domains/organizations/organization.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { OneTimeCodePurpose } from '../src/entities/otp/one-time-code-purpose.enum.js';
import {
  OneTimeCode,
  type OneTimeCodeDocument,
} from '../src/entities/otp/one-time-code.schema.js';
import { codeFrom } from './helpers/mail-outbox.js';
import { createTestApp, type TestApp, webHeaders } from './helpers/create-test-app.js';

const PASSWORD = 'the-first-password-123';
const NEW_PASSWORD = 'a-brand-new-password-456';
const INVALID_CODE = {
  statusCode: 400,
  code: 'INVALID_OR_EXPIRED_CODE',
  message: 'This code is not valid or has expired.',
};

describe('account endpoints (R43 to R49, R42)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let codes: Model<OneTimeCodeDocument>;
  let activity: Model<ActivityRecordDocument>;
  let codeService: OneTimeCodeService;
  let hasher: PasswordHasher;
  let vouchline: OrganizationDocument;
  let archived: OrganizationDocument;

  const agent = () => t.webAgent();
  const server = () => t.app.getHttpServer();
  const signIn = (browser: ReturnType<typeof agent>, email: string, password = PASSWORD) =>
    browser.post('/auth/login').send({ email, password });

  async function createUser(
    email: string,
    overrides: Partial<Pick<User, 'status' | 'firstName' | '_organizationId' | 'passwordHash'>> = {},
  ) {
    const status = overrides.status ?? UserStatus.Active;
    return users.create({
      firstName: 'Ola',
      lastName: 'Person',
      phoneNumber: '0000000000',
      email,
      _organizationId: vouchline._id,
      status,
      ...(status === UserStatus.Invited ? {} : { passwordHash: await hasher.hash(PASSWORD) }),
      ...overrides,
    });
  }

  /** An invited user and the plain code from their invitation (the email step is not under test here). */
  async function invite(email: string) {
    const user = await createUser(email, { status: UserStatus.Invited });
    const { code } = await codeService.issue(user._id, OneTimeCodePurpose.Invitation);
    return { user, code };
  }

  async function requestResetCode(email: string): Promise<string> {
    await agent().post('/auth/password/forgot').send({ email }).expect(202);
    return codeFrom(await t.outbox.waitFor(email, 'reset code'));
  }

  const activityFor = (userId: Types.ObjectId) =>
    activity.find({ _userId: userId }).sort({ _id: 1 }).lean();

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    codes = t.moduleRef.get(getModelToken(OneTimeCode.name));
    activity = t.moduleRef.get(getModelToken(ActivityRecord.name));
    codeService = t.moduleRef.get(OneTimeCodeService, { strict: false });
    hasher = t.moduleRef.get(PasswordHasher, { strict: false });
    await Promise.all([users.init(), organizations.init(), codes.init(), activity.init()]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await t.deleteOwnKeys();
    t.outbox.clear();
    // The history refuses deletes through Mongoose by design, so test cleanup uses the raw collection.
    await activity.collection.deleteMany({});
    await Promise.all([users.deleteMany({}), organizations.deleteMany({}), codes.deleteMany({})]);
    vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    archived = await organizations.create({
      name: 'Old Org',
      domain: OrganizationDomain.Investor,
      status: OrganizationStatus.Archived,
    });
  });

  describe('accepting an invitation (R43, R51, R52)', () => {
    it('sets the password, activates the account and records it; the code cannot be used again', async () => {
      const { user, code } = await invite('new.member@example.test');

      const response = await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'New.Member@Example.test', code, password: PASSWORD });
      expect(response.status).toBe(204);

      const stored = await users.findById(user._id).select('+passwordHash');
      expect(stored!.status).toBe(UserStatus.Active);
      expect(stored!.passwordHash).toMatch(/^\$argon2id\$/);
      expect(stored!.passwordChangedDateTime).toBeInstanceOf(Date);
      expect((await activityFor(user._id)).map((r) => r.action)).toEqual([
        ActivityAction.InvitationAccepted,
      ]);

      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: PASSWORD })
        .expect(400, INVALID_CODE);
    });

    it('does not sign the person in; they sign in afterwards with the new password', async () => {
      const { code } = await invite('new.member@example.test');
      const browser = agent();
      await browser
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: PASSWORD })
        .expect(204);

      await browser.get('/auth/session').expect(401);
      await signIn(browser, 'new.member@example.test').expect(200);
    });

    it('a code typed in lower case with a hyphen works', async () => {
      const { code } = await invite('new.member@example.test');
      const typed = `${code.slice(0, 5)}-${code.slice(5)}`.toLowerCase();
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code: typed, password: PASSWORD })
        .expect(204);
    });

    it('R52: after 5 wrong codes even the right one is refused, and the user stays invited', async () => {
      const { user, code } = await invite('new.member@example.test');
      for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) {
        await agent()
          .post('/auth/invitation/accept')
          .send({ email: 'new.member@example.test', code: 'WRONGCODE1', password: PASSWORD })
          .expect(400, INVALID_CODE);
      }
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: PASSWORD })
        .expect(400, INVALID_CODE);
      expect((await users.findById(user._id))!.status).toBe(UserStatus.Invited);
    });

    it(`R52: the code expires after ${INVITATION_CODE_LIFETIME_HOURS} hours`, async () => {
      const { code } = await invite('new.member@example.test');
      t.clock.advanceSeconds(INVITATION_CODE_LIFETIME_HOURS * 3600 + 1);
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: PASSWORD })
        .expect(400, INVALID_CODE);
    });

    it('R52: a newly issued code (resend) cancels the earlier one', async () => {
      const { user, code: first } = await invite('new.member@example.test');
      const { code: second } = await codeService.issue(user._id, OneTimeCodePurpose.Invitation);
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code: first, password: PASSWORD })
        .expect(400, INVALID_CODE);
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code: second, password: PASSWORD })
        .expect(204);
    });

    it('every refusal looks the same, so nothing reveals whether an account exists', async () => {
      await createUser('active@example.test');
      await createUser('gone@example.test', { status: UserStatus.Deactivated });
      // An organization cannot be changed once a user exists, so create the user inside the archived one.
      const archivedUser = await createUser('archived@example.test', {
        status: UserStatus.Invited,
        _organizationId: archived._id,
      });
      const inArchived = await codeService.issue(archivedUser._id, OneTimeCodePurpose.Invitation);
      const invited = await invite('invited@example.test');

      const attempts = [
        { email: 'nobody@example.test', code: 'ABCDE-FGHJK' },
        { email: 'active@example.test', code: 'ABCDE-FGHJK' },
        { email: 'gone@example.test', code: 'ABCDE-FGHJK' },
        { email: 'archived@example.test', code: inArchived.code },
        { email: 'invited@example.test', code: 'WRONG-WRONG' },
      ];
      for (const attempt of attempts) {
        const response = await agent()
          .post('/auth/invitation/accept')
          .send({ ...attempt, password: PASSWORD });
        expect(response.status, attempt.email).toBe(400);
        expect(response.body, attempt.email).toEqual(INVALID_CODE);
      }
      // The wrong guess at the invited user did not break their real code.
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'invited@example.test', code: invited.code, password: PASSWORD })
        .expect(204);
    });

    it('R49: a password under 12 characters is refused before the code is touched', async () => {
      const { code } = await invite('new.member@example.test');
      const response = await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: 'short-pw-1' });
      expect(response.status).toBe(400);
      expect(response.body.code).toBeUndefined();

      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: PASSWORD })
        .expect(204);
    });

    it('two requests with the same code at once: exactly one succeeds', async () => {
      const { code } = await invite('new.member@example.test');
      const send = () =>
        agent()
          .post('/auth/invitation/accept')
          .send({ email: 'new.member@example.test', code, password: PASSWORD });
      const statuses = (await Promise.all([send(), send()])).map((r) => r.status).sort();
      expect(statuses).toEqual([204, 400]);
    });
  });

  describe('malformed bodies never reach the database or crash the server', () => {
    const allRoutes = [
      '/auth/invitation/accept',
      '/auth/password/forgot',
      '/auth/password/reset',
    ];
    const codeRoutes = ['/auth/invitation/accept', '/auth/password/reset'];
    // Refused by every route: the email is missing, not text, or not an email.
    const badEmailBodies: unknown[] = [
      [],
      'text',
      {},
      { email: { $ne: null }, code: { $ne: null }, password: { $ne: null } },
      { email: ['a@b.test'], code: ['x'], password: ['y'] },
      { email: 'not-an-email', code: 'x', password: PASSWORD },
      { email: `${'a'.repeat(300)}@b.test`, code: 'x', password: PASSWORD },
    ];
    // Refused by the routes that take a code and a password, even with a good email.
    const badCodeOrPasswordBodies: unknown[] = [
      { email: 'a@b.test', code: 12345678, password: PASSWORD },
      { email: 'a@b.test', code: 'x'.repeat(500), password: PASSWORD },
      { email: 'a@b.test', code: 'x', password: 'p'.repeat(5000) },
      { email: 'a@b.test', code: { $ne: null }, password: PASSWORD },
      { email: 'a@b.test', code: 'x', password: { $ne: null } },
    ];

    it('answers 400 for every one of them', async () => {
      const cases = [
        ...allRoutes.flatMap((route) => badEmailBodies.map((body) => ({ route, body }))),
        ...codeRoutes.flatMap((route) => badCodeOrPasswordBodies.map((body) => ({ route, body }))),
      ];
      for (const { route, body } of cases) {
        const response = await request(server())
          .post(route)
          .set(webHeaders)
          .send(body as object);
        expect(response.status, `${route} ${JSON.stringify(body)?.slice(0, 60)}`).toBe(400);
      }
    });
  });

  describe('forgot password (R44, R45)', () => {
    const EXPECTED = { message: 'If an account exists for this email, a code has been sent.' };

    it('emails an eight-digit code to an active account', async () => {
      await createUser('member@example.test');
      await agent().post('/auth/password/forgot').send({ email: 'Member@Example.test' }).expect(202, EXPECTED);

      const email = await t.outbox.waitFor('member@example.test', 'reset code');
      expect(codeFrom(email)).toMatch(/^\d{8}$/);
      expect(email.text).toContain('15 minutes');
    });

    it('R44: the answer is identical whether or not the account exists, and nothing is sent for the rest', async () => {
      await createUser('active@example.test');
      await createUser('gone@example.test', { status: UserStatus.Deactivated });
      await createUser('archived@example.test', { _organizationId: archived._id });
      await invite('invited@example.test');

      const bodies = [];
      for (const email of [
        'active@example.test',
        'nobody@example.test',
        'gone@example.test',
        'archived@example.test',
        'invited@example.test',
      ]) {
        const response = await agent().post('/auth/password/forgot').send({ email });
        expect(response.status, email).toBe(202);
        bodies.push(response.body);
      }
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      expect(bodies[0]).toEqual(EXPECTED);

      await t.outbox.waitFor('active@example.test', 'reset code');
      for (const email of ['nobody', 'gone', 'archived']) {
        expect(t.outbox.to(`${email}@example.test`)).toEqual([]);
      }
      // The invited user got no reset email; their invitation email is a separate flow.
      expect(t.outbox.to('invited@example.test')).toEqual([]);
    });

    it('R45: a new code cancels the previous one', async () => {
      await createUser('member@example.test');
      const first = await requestResetCode('member@example.test');
      t.outbox.clear();
      const second = await requestResetCode('member@example.test');
      expect(second).not.toBe(first);

      await agent()
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code: first, password: NEW_PASSWORD })
        .expect(400, INVALID_CODE);
      await agent()
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code: second, password: NEW_PASSWORD })
        .expect(204);
    });

    it('an unreachable mail server does not change the answer', async () => {
      await createUser('member@example.test');
      t.outbox.failing = true;
      await agent().post('/auth/password/forgot').send({ email: 'member@example.test' }).expect(202, EXPECTED);
    });

    it('does not take noticeably longer for an existing account (coarse check)', async () => {
      await createUser('member@example.test');
      const median = async (email: string) => {
        const times: number[] = [];
        for (let i = 0; i < 7; i += 1) {
          const started = performance.now();
          await agent().post('/auth/password/forgot').send({ email }).expect(202);
          times.push(performance.now() - started);
        }
        return times.sort((a, b) => a - b)[3];
      };
      const existing = await median('member@example.test');
      const unknown = await median('nobody@example.test');
      expect(existing / unknown).toBeLessThan(3);
      expect(unknown / existing).toBeLessThan(3);
    });
  });

  describe('resetting the password (R44 to R48)', () => {
    it('sets the new password, ends every session, emails the person and records it', async () => {
      const user = await createUser('member@example.test');
      const phone = agent();
      const laptop = agent();
      await signIn(phone, 'member@example.test').expect(200);
      await signIn(laptop, 'member@example.test').expect(200);
      const code = await requestResetCode('member@example.test');

      const browser = agent();
      await browser
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code, password: NEW_PASSWORD })
        .expect(204);

      for (const device of [phone, laptop]) {
        const response = await device.get('/auth/session');
        expect(response.status).toBe(401);
        expect(response.body.code).toBe('SESSION_ENDED');
      }
      await browser.get('/auth/session').expect(401); // a reset does not sign anyone in
      await signIn(agent(), 'member@example.test', PASSWORD).expect(401);
      await signIn(agent(), 'member@example.test', NEW_PASSWORD).expect(200);

      const notice = await t.outbox.waitFor('member@example.test', 'was changed');
      expect(notice.text).toContain('reset');
      expect(notice.text).not.toContain(NEW_PASSWORD);
      expect(notice.text).not.toContain(code);
      expect((await activityFor(user._id)).map((r) => r.action)).toContain(ActivityAction.PasswordReset);
    });

    it('R45: the code works once', async () => {
      await createUser('member@example.test');
      const code = await requestResetCode('member@example.test');
      const body = { email: 'member@example.test', code, password: NEW_PASSWORD };
      await agent().post('/auth/password/reset').send(body).expect(204);
      await agent().post('/auth/password/reset').send(body).expect(400, INVALID_CODE);
    });

    it(`R45: the code expires after ${PASSWORD_RESET_CODE_LIFETIME_MINUTES} minutes`, async () => {
      await createUser('member@example.test');
      const code = await requestResetCode('member@example.test');
      t.clock.advanceSeconds(PASSWORD_RESET_CODE_LIFETIME_MINUTES * 60 + 1);
      await agent()
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code, password: NEW_PASSWORD })
        .expect(400, INVALID_CODE);
    });

    it('R45: after 5 wrong codes even the right one is refused, and the password is unchanged', async () => {
      await createUser('member@example.test');
      const code = await requestResetCode('member@example.test');
      for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) {
        await agent()
          .post('/auth/password/reset')
          .send({ email: 'member@example.test', code: '00000000', password: NEW_PASSWORD })
          .expect(400, INVALID_CODE);
      }
      await agent()
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code, password: NEW_PASSWORD })
        .expect(400, INVALID_CODE);
      await signIn(agent(), 'member@example.test', PASSWORD).expect(200);
    });

    it('R48: a user deactivated after asking for a code can no longer reset', async () => {
      const user = await createUser('member@example.test');
      const code = await requestResetCode('member@example.test');
      await users.updateOne({ _id: user._id }, { status: UserStatus.Deactivated });

      await agent()
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code, password: NEW_PASSWORD })
        .expect(400, INVALID_CODE);
      const stored = await users.findById(user._id).select('+passwordHash');
      expect(await hasher.verify(PASSWORD, stored!.passwordHash!)).toBe(true);
    });

    it('a reset with an unknown email or a wrong code looks exactly the same', async () => {
      await createUser('member@example.test');
      await requestResetCode('member@example.test');
      const unknown = await agent()
        .post('/auth/password/reset')
        .send({ email: 'nobody@example.test', code: '12345678', password: NEW_PASSWORD });
      const wrong = await agent()
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code: '12345678', password: NEW_PASSWORD });
      expect(unknown.status).toBe(400);
      expect(unknown.body).toEqual(wrong.body);
    });

    it('two resets with the same code at once: exactly one succeeds', async () => {
      await createUser('member@example.test');
      const code = await requestResetCode('member@example.test');
      const send = (password: string) =>
        agent().post('/auth/password/reset').send({ email: 'member@example.test', code, password });
      const results = await Promise.all([send(NEW_PASSWORD), send('another-new-password-789')]);
      expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
    });

    it('a failing mail server after the reset does not undo or fail it', async () => {
      await createUser('member@example.test');
      const code = await requestResetCode('member@example.test');
      t.outbox.failing = true;
      await agent()
        .post('/auth/password/reset')
        .send({ email: 'member@example.test', code, password: NEW_PASSWORD })
        .expect(204);
      await signIn(agent(), 'member@example.test', NEW_PASSWORD).expect(200);
    });
  });

  describe('changing the password (R46 to R48)', () => {
    const change = (browser: ReturnType<typeof agent>, currentPassword = PASSWORD, newPassword = NEW_PASSWORD) =>
      browser.post('/auth/password/change').send({ currentPassword, newPassword });

    it('changes it, keeps this browser signed in on a new session id, ends the others, emails and records', async () => {
      const user = await createUser('member@example.test');
      const here = agent();
      const elsewhere = agent();
      const login = await signIn(here, 'member@example.test').expect(200);
      await signIn(elsewhere, 'member@example.test').expect(200);

      const response = await change(here);

      expect(response.status).toBe(200);
      expect(response.body.email).toBe('member@example.test');
      const before = cookieOf(login);
      const after = cookieOf(response);
      expect(after).toBeDefined();
      expect(after).not.toBe(before);

      await here.get('/auth/session').expect(200);
      const other = await elsewhere.get('/auth/session');
      expect(other.status).toBe(401);
      expect(other.body.code).toBe('SESSION_ENDED');
      expect(await t.store.countUserSessions(user._id.toHexString())).toBe(1);

      await signIn(agent(), 'member@example.test', PASSWORD).expect(401);
      await signIn(agent(), 'member@example.test', NEW_PASSWORD).expect(200);

      const notice = await t.outbox.waitFor('member@example.test', 'was changed');
      expect(notice.text).toContain('changed');
      expect(notice.text).not.toContain(NEW_PASSWORD);
      expect((await activityFor(user._id)).map((r) => r.action)).toContain(ActivityAction.PasswordChanged);
    });

    it('a wrong current password is refused without signing the person out, and nothing changes', async () => {
      const user = await createUser('member@example.test');
      const here = agent();
      await signIn(here, 'member@example.test').expect(200);

      const response = await change(here, 'not-my-current-password');

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('INVALID_CURRENT_PASSWORD');
      await here.get('/auth/session').expect(200);
      const stored = await users.findById(user._id).select('+passwordHash');
      expect(await hasher.verify(PASSWORD, stored!.passwordHash!)).toBe(true);
      expect(await activityFor(user._id)).toEqual([
        expect.objectContaining({ action: ActivityAction.SignIn }),
      ]);
    });

    it('R49: a new password under 12 characters is refused', async () => {
      await createUser('member@example.test');
      const here = agent();
      await signIn(here, 'member@example.test').expect(200);
      await change(here, PASSWORD, 'too-short-1').expect(400);
      await signIn(agent(), 'member@example.test', PASSWORD).expect(200);
    });

    it('needs a session', async () => {
      const response = await change(agent());
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('UNAUTHENTICATED');
    });

    it('two changes at once with the same current password: exactly one wins', async () => {
      await createUser('member@example.test');
      const first = agent();
      const second = agent();
      await signIn(first, 'member@example.test').expect(200);
      await signIn(second, 'member@example.test').expect(200);

      const results = await Promise.all([
        change(first, PASSWORD, NEW_PASSWORD),
        change(second, PASSWORD, 'another-new-password-789'),
      ]);

      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      const loser = results.find((r) => r.status !== 200)!;
      expect([400, 409]).toContain(loser.status);
      if (loser.status === 409) expect(loser.body.code).toBe('PASSWORD_CHANGE_CONFLICT');
    });

    it('a failing mail server after the change does not fail it', async () => {
      await createUser('member@example.test');
      const here = agent();
      await signIn(here, 'member@example.test').expect(200);
      t.outbox.failing = true;
      await change(here).expect(200);
    });
  });

  describe('sessions older than a password change (safety net, R47)', () => {
    it('a session created before a password change is ended at its next refresh, even if nothing ended it directly', async () => {
      const user = await createUser('member@example.test');
      const device = agent();
      await signIn(device, 'member@example.test').expect(200);

      // Simulates the direct session-ending step having failed: only the password record changed.
      t.clock.advanceSeconds(5);
      await users.updateOne({ _id: user._id }, { passwordChangedDateTime: t.clock.now() });
      t.clock.advanceSeconds(PERMISSION_REFRESH_INTERVAL_SECONDS + 1);

      const response = await device.get('/auth/session');
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('SESSION_ENDED');
    });

    it('a session created after the change is not affected', async () => {
      const user = await createUser('member@example.test');
      await users.updateOne({ _id: user._id }, { passwordChangedDateTime: t.clock.now() });
      t.clock.advanceSeconds(5);
      const device = agent();
      await signIn(device, 'member@example.test').expect(200);
      t.clock.advanceSeconds(PERMISSION_REFRESH_INTERVAL_SECONDS + 1);
      await device.get('/auth/session').expect(200);
    });
  });

  describe('sign-in records (R42)', () => {
    it('a successful sign-in is recorded and failed ones are not', async () => {
      const user = await createUser('member@example.test');
      await signIn(agent(), 'member@example.test', 'wrong-password-123').expect(401);
      await signIn(agent(), 'nobody@example.test').expect(401);
      expect(await activityFor(user._id)).toEqual([]);

      await signIn(agent(), 'member@example.test').expect(200);

      const records = await activityFor(user._id);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        action: ActivityAction.SignIn,
        _organizationId: vouchline._id,
      });
      expect(records[0].occurredDateTime).toBeInstanceOf(Date);
    });

    it('if the record cannot be saved, no session is created', async () => {
      const user = await createUser('member@example.test');
      const service = t.moduleRef.get(ActivityService, { strict: false });
      vi.spyOn(service, 'record').mockRejectedValueOnce(new Error('database unavailable'));

      const device = agent();
      const response = await signIn(device, 'member@example.test');

      expect(response.status).toBe(500);
      expect(await t.store.countUserSessions(user._id.toHexString())).toBe(0);
      await device.get('/auth/session').expect(401);
    });
  });

  describe('the activity history is insert-only (R42)', () => {
    async function oneRecord() {
      const user = await createUser('member@example.test');
      await signIn(agent(), 'member@example.test').expect(200);
      const record = await activity.findOne({ _userId: user._id });
      return record!;
    }

    it('refuses updates, replacements and deletes by every Mongoose route', async () => {
      const record = await oneRecord();
      const refusals: Array<() => unknown> = [
        () => activity.updateOne({ _id: record._id }, { action: ActivityAction.PasswordReset }),
        () => activity.updateMany({}, { action: ActivityAction.PasswordReset }),
        () => activity.findOneAndUpdate({ _id: record._id }, { action: ActivityAction.PasswordReset }),
        () => activity.replaceOne({ _id: record._id }, { action: ActivityAction.PasswordReset }),
        () => activity.deleteOne({ _id: record._id }),
        () => activity.deleteMany({}),
        () => activity.findOneAndDelete({ _id: record._id }),
        () => record.deleteOne(),
        () => {
          record.occurredDateTime = new Date(0);
          return record.save();
        },
        () => activity.bulkWrite([{ deleteOne: { filter: { _id: record._id } } }]),
      ];
      for (const [index, attempt] of refusals.entries()) {
        await expect(Promise.resolve().then(attempt), `attempt ${index + 1}`).rejects.toThrow(
          ACTIVITY_HISTORY_IS_INSERT_ONLY,
        );
      }
      const unchanged = await activity.findById(record._id);
      expect(unchanged!.action).toBe(ActivityAction.SignIn);
    });

    it('a record and the change it describes are saved together or not at all', async () => {
      const { user, code } = await invite('new.member@example.test');
      const service = t.moduleRef.get(ActivityService, { strict: false });
      vi.spyOn(service, 'record').mockRejectedValueOnce(new Error('database unavailable'));

      const response = await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: PASSWORD });

      expect(response.status).toBe(500);
      expect((await users.findById(user._id))!.status).toBe(UserStatus.Invited);
      // The code was not spent, so a retry works.
      await agent()
        .post('/auth/invitation/accept')
        .send({ email: 'new.member@example.test', code, password: PASSWORD })
        .expect(204);
    });
  });
});

function cookieOf(response: request.Response): string | undefined {
  const cookies = (response.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))?.split(';')[0];
}
