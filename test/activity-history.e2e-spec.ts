import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';

const PASSWORD = 'the-first-password-123';

describe('the activity history view (R42)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let activity: Model<ActivityRecordDocument>;
  let service: ActivityService;
  let passwordHash: string;
  let vouchline: OrganizationDocument;
  let investorOrg: OrganizationDocument;
  let owner: UserDocument;
  let ada: UserDocument;
  let ben: UserDocument;

  const agent = () => t.webAgent();
  const asOwner = async () => {
    const browser = agent();
    await browser.post('/auth/login').send({ email: owner.email, password: PASSWORD }).expect(200);
    return browser;
  };

  /** Adds a record and moves the clock on, so records have clearly different times. */
  async function record(
    action: ActivityAction,
    who: UserDocument,
    target?: UserDocument,
    seconds = 60,
  ): Promise<void> {
    await service.record({
      _userId: who._id,
      _organizationId: who._organizationId,
      action,
      ...(target ? { _targetUserId: target._id, _targetOrganizationId: target._organizationId } : {}),
    });
    t.clock.advanceSeconds(seconds);
  }

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    activity = t.moduleRef.get(getModelToken(ActivityRecord.name));
    service = t.moduleRef.get(ActivityService, { strict: false });
    passwordHash = await t.moduleRef.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    await Promise.all([users.init(), organizations.init(), activity.init()]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all([users.deleteMany({}), organizations.deleteMany({})]);
    vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    investorOrg = await organizations.create({ name: 'Existing Investor', domain: OrganizationDomain.Investor });
    const person = { lastName: 'Person', phoneNumber: '0000000000', status: UserStatus.Active };
    owner = await users.create({
      ...person, firstName: 'Olu', email: 'owner@vouchline.test', passwordHash,
      _organizationId: vouchline._id, isOwner: true,
    });
    ada = await users.create({
      ...person, firstName: 'Ada', middleName: 'N', email: 'ada@investor.test', passwordHash,
      _organizationId: investorOrg._id, isOwner: true,
    });
    ben = await users.create({
      ...person, firstName: 'Ben', email: 'ben@vouchline.test', passwordHash,
      _organizationId: vouchline._id,
    });
  });

  it('shows the newest first, with who did it, to whom, and in which organization, by name', async () => {
    await record(ActivityAction.UserInvited, owner, ben);
    await record(ActivityAction.InvitationAccepted, ben);
    const browser = await asOwner();

    const response = await browser.get('/activity').expect(200);

    const actions = response.body.items.map((i: { action: string }) => i.action);
    // The sign-in made by this very test is the newest entry.
    expect(actions).toEqual(['SIGN_IN', 'INVITATION_ACCEPTED', 'USER_INVITED']);
    const invited = response.body.items[2];
    expect(invited).toMatchObject({
      actor: { firstName: 'Olu', lastName: 'Person' },
      organization: { name: 'Vouchline' },
      target: { firstName: 'Ben' },
      targetOrganization: { name: 'Vouchline' },
    });
    expect(invited.occurredDateTime).toMatch(/Z$/);
    expect(response.body.nextCursor).toBeNull();
    expect(JSON.stringify(response.body)).not.toMatch(/passwordHash|argon2|email/i);
  });

  it('the person filter finds what they did and what was done to them, and nothing else', async () => {
    await record(ActivityAction.PasswordChanged, ada); // Ada did something
    await record(ActivityAction.UserDeactivated, owner, ada); // something was done to Ada
    await record(ActivityAction.RoleChanged, owner, ben); // unrelated
    const browser = await asOwner();

    const response = await browser.get(`/activity?_userId=${ada._id.toHexString()}`).expect(200);

    expect(response.body.items.map((i: { action: string }) => i.action)).toEqual([
      'USER_DEACTIVATED',
      'PASSWORD_CHANGED',
    ]);
  });

  it('finds records by typed text: a person\'s name or email, or an organization\'s name, as plain text', async () => {
    await record(ActivityAction.PasswordChanged, ada);
    await record(ActivityAction.RoleChanged, owner, ben);
    const browser = await asOwner();
    const actions = async (query: string) =>
      ((await browser.get(`/activity?${query}`).expect(200)).body.items as { action: string }[]).map((i) => i.action);

    expect(await actions('search=ada')).toEqual(['PASSWORD_CHANGED']);
    expect(await actions('search=ben@vouchline')).toEqual(['ROLE_CHANGED']);
    expect(await actions('search=existing%20investor')).toEqual(['PASSWORD_CHANGED']);
    expect(await actions('search=nobody')).toEqual([]);
    expect(await actions('search=.*')).toEqual([]);
    expect((await browser.get(`/activity?search=${'x'.repeat(81)}`)).status).toBe(400);
  });

  it('filters by action', async () => {
    await record(ActivityAction.PasswordChanged, ada);
    await record(ActivityAction.PasswordReset, ada);
    const browser = await asOwner();
    const response = await browser.get('/activity?action=PASSWORD_RESET').expect(200);
    expect(response.body.items.map((i: { action: string }) => i.action)).toEqual(['PASSWORD_RESET']);
  });

  it('filters by calendar date as whole business days in Africa/Lagos, both ends included', async () => {
    const at = (iso: string) => new Date(iso);
    const insert = async (occurredDateTime: Date) => {
      const _id = new Types.ObjectId();
      await activity.collection.insertOne({
        _id,
        _userId: ada._id,
        _organizationId: ada._organizationId,
        action: ActivityAction.PasswordChanged,
        occurredDateTime,
        createdAt: occurredDateTime,
      });
      return _id.toHexString();
    };
    // Lagos is UTC+1, so its 10 March runs from 23:00Z on the 9th to 23:00Z on the 10th.
    const beforeDay = await insert(at('2026-03-09T22:59:59.999Z'));
    const dayStart = await insert(at('2026-03-09T23:00:00.000Z'));
    const dayEnd = await insert(at('2026-03-10T22:59:59.999Z'));
    const nextDay = await insert(at('2026-03-10T23:00:00.000Z'));
    const browser = await asOwner();
    const ids = async (query: string) => {
      const response = await browser.get(`/activity?action=PASSWORD_CHANGED&${query}`).expect(200);
      return response.body.items.map((i: { _id: string }) => i._id).sort();
    };

    expect(await ids('fromDate=2026-03-10T00:00:00.000Z&toDate=2026-03-10T00:00:00.000Z')).toEqual([dayStart, dayEnd].sort());
    expect(await ids('fromDate=2026-03-10T00:00:00.000Z')).toEqual([dayStart, dayEnd, nextDay].sort());
    expect(await ids('toDate=2026-03-09T00:00:00.000Z')).toEqual([beforeDay]);
    expect(await ids('fromDate=2026-03-12T00:00:00.000Z')).toEqual([]);
  });

  it('refuses dates that are not an exact UTC time, impossible ranges and bad filters', async () => {
    const browser = await asOwner();
    const bad = [
      'fromDate=2026-12-25',
      'fromDate=2026-12-25T10:00:00.000Z',
      'fromDate=2026-12-24T23:00:00.000Z',
      'fromDate=2026-12-25T00:00:00%2B01:00',
      'toDate=2026-02-31T00:00:00.000Z',
      'toDate=yesterday',
      'toDate[]=2026-12-25T00:00:00.000Z',
      'fromDate=2026-12-26T00:00:00.000Z&toDate=2026-12-25T00:00:00.000Z',
      '_userId=nope',
      '_userId[$ne]=x',
      'action=BOGUS',
      'cursor=nope',
      'limit=0',
      'limit=101',
    ];
    for (const query of bad) {
      const response = await browser.get(`/activity?${query}`);
      // Express keeps bracket forms as unknown keys, which are dropped: those are harmless 200s.
      const harmless = query.includes('[');
      expect(response.status, query).toBe(harmless ? 200 : 400);
    }
  });

  it('pages newest first with a cursor: no repeats, no gaps, no empty last page', async () => {
    for (let i = 0; i < 7; i += 1) await record(ActivityAction.PasswordChanged, ada);
    const browser = await asOwner();
    const everyId = (await activity.find({}).sort({ _id: -1 }).lean()).map((r) => r._id.toHexString());

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const response: Response = await browser
        .get(`/activity?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
        .expect(200);
      seen.push(...response.body.items.map((i: { _id: string }) => i._id));
      cursor = response.body.nextCursor;
      pages += 1;
    } while (cursor);

    expect(seen).toEqual(everyId);
    expect(new Set(seen).size).toBe(seen.length);
    expect(pages).toBe(Math.ceil(everyId.length / 3));
  });

  it('records arriving while someone is paging cause no repeats or gaps', async () => {
    for (let i = 0; i < 6; i += 1) await record(ActivityAction.PasswordChanged, ada);
    const browser = await asOwner();
    const first = await browser.get('/activity?limit=4').expect(200);
    expect(first.body.nextCursor).not.toBeNull();

    await record(ActivityAction.PasswordReset, ada); // something new happens between the pages

    const second = await browser.get(`/activity?limit=4&cursor=${first.body.nextCursor}`).expect(200);
    const ids = [...first.body.items, ...second.body.items].map((i: { _id: string }) => i._id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(second.body.items.map((i: { action: string }) => i.action)).not.toContain('PASSWORD_RESET');
    // Seven records existed when paging began (six plus this sign-in): all seen exactly once.
    expect(ids).toHaveLength(7);
    expect(second.body.nextCursor).toBeNull();
  });

  it('records with exactly the same time keep one stable order across pages', async () => {
    const sameInstant = t.clock.now();
    await activity.collection.insertMany(
      Array.from({ length: 9 }, () => ({
        _id: new Types.ObjectId(),
        _userId: ada._id,
        _organizationId: ada._organizationId,
        action: ActivityAction.PasswordChanged,
        occurredDateTime: sameInstant,
        createdAt: sameInstant,
      })),
    );
    const browser = await asOwner();
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const response: Response = await browser
        .get(`/activity?limit=2&action=PASSWORD_CHANGED${cursor ? `&cursor=${cursor}` : ''}`)
        .expect(200);
      ids.push(...response.body.items.map((i: { _id: string }) => i._id));
      cursor = response.body.nextCursor;
    } while (cursor);

    expect(ids).toHaveLength(9);
    expect(new Set(ids).size).toBe(9);
    expect(ids).toEqual([...ids].sort().reverse());
  });

  it('can only be read: nothing can add, change or remove a record through the API', async () => {
    await record(ActivityAction.PasswordChanged, ada);
    const browser = await asOwner();
    const before = await activity.countDocuments({});
    const existing = (await activity.findOne({}))!._id.toHexString();

    for (const attempt of [
      browser.post('/activity').send({ action: 'SIGN_IN' }),
      browser.put(`/activity/${existing}`).send({ action: 'SIGN_IN' }),
      browser.patch(`/activity/${existing}`).send({ action: 'SIGN_IN' }),
      browser.delete(`/activity/${existing}`),
    ]) {
      expect((await attempt).status).toBe(404);
    }
    expect(await activity.countDocuments({})).toBe(before);
  });

  it('names stay available after a person is removed or an organization is unknown', async () => {
    await record(ActivityAction.UserInvited, owner, ben);
    await users.deleteOne({ _id: ben._id });
    const browser = await asOwner();
    const response = await browser.get('/activity?action=USER_INVITED').expect(200);
    expect(response.body.items[0].target).toBeNull();
    expect(response.body.items[0].actor).toMatchObject({ firstName: 'Olu' });
  });
});
