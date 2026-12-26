import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { ActivityAction } from '../src/entities/domains/activity/activity-action.enum.js';
import {
  ActivityRecord,
  type ActivityRecordDocument,
} from '../src/entities/domains/activity/activity-record.schema.js';
import { Agreement, type AgreementDocument } from '../src/entities/domains/agreements/agreement.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../src/entities/domains/organizations/organization.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { SEEDED_ROLES } from '../src/entities/domains/roles/seeded-roles.js';
import { Instalment, type InstalmentDocument } from '../src/entities/domains/schedules/instalment.schema.js';
import { Milestone, type MilestoneDocument } from '../src/entities/domains/schedules/milestone.schema.js';
import {
  MonitoringDate,
  type MonitoringDateDocument,
} from '../src/entities/domains/schedules/monitoring-date.schema.js';
import { Position, type PositionDocument } from '../src/entities/domains/transactions/position.schema.js';
import { TransactionStatus } from '../src/entities/domains/transactions/transaction-status.enum.js';
import {
  Transaction,
  type TransactionDocument,
} from '../src/entities/domains/transactions/transaction.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';

const PASSWORD = 'the-first-password-123';
const NOT_FOUND = { statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Not found.' };
const START = '2020-01-01T00:00:00.000Z';
const PAST = '2020-06-01T00:00:00.000Z';
const FUTURE = '2099-01-01T00:00:00.000Z';
/** N100m of capital, in kobo. */
const CAPITAL_KOBO = 10_000_000_000;

describe('milestones, monitoring dates and repayment instalments (R19, R22 to R24, R37)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let roles: Model<RoleDocument>;
  let transactions: Model<TransactionDocument>;
  let positions: Model<PositionDocument>;
  let agreements: Model<AgreementDocument>;
  let milestones: Model<MilestoneDocument>;
  let monitoringDates: Model<MonitoringDateDocument>;
  let instalments: Model<InstalmentDocument>;
  let activity: Model<ActivityRecordDocument>;
  let passwordHash: string;
  let vouchline: OrganizationDocument;
  let investorA: OrganizationDocument;
  let investorB: OrganizationDocument;
  let alpha: OrganizationDocument;

  const EMAIL = {
    owner: 'owner@vouchline.test',
    officer: 'officer@vouchline.test',
    reviewer: 'reviewer@vouchline.test',
    investorA: 'a@investor.test',
    investorB: 'b@investor.test',
    alpha: 'alpha@investee.test',
  } as const;

  const signedIn = async (email: string) => {
    const browser = t.webAgent();
    await browser.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return browser;
  };
  type Browser = Awaited<ReturnType<typeof signedIn>>;
  const idOf = (organization: OrganizationDocument) => organization._id.toHexString();

  /** A transaction starting in 2020 with investor A (N100m) and investor B (N60m), each with an agreement. */
  async function setUp() {
    const officer = await signedIn(EMAIL.officer);
    const created = await officer
      .post('/transactions')
      .send({
        _investeeOrganizationId: idOf(alpha),
        activity: 'Sesame procurement and sale',
        commodity: 'SESAME',
        startDate: START,
        expectedVolumeInput: '100',
        expectedVolumeUnit: 'TONNE',
        procurementPriceInput: '1000000',
        projectedSellingPriceInput: '1250000',
      })
      .expect(201);
    const transactionId = created.body._id as string;
    const positionA = (await officer.post(`/transactions/${transactionId}/positions`).send({ _investorOrganizationId: idOf(investorA), capitalInput: '100000000' }).expect(201)).body as { _id: string; version: number };
    const positionB = (await officer.post(`/transactions/${transactionId}/positions`).send({ _investorOrganizationId: idOf(investorB), capitalInput: '60000000' }).expect(201)).body as { _id: string; version: number };
    const owner = await signedIn(EMAIL.owner);
    for (const [investor, reference] of [[investorA, 'AGR-A'], [investorB, 'AGR-B']] as const) {
      await owner.post(`/transactions/${transactionId}/agreements`).send({ _investorOrganizationId: idOf(investor), reference, startDate: START }).expect(201);
    }
    return { officer, owner, transactionId, positionA, positionB };
  }

  const instalmentPath = (transactionId: string, positionId: string) => `/transactions/${transactionId}/positions/${positionId}/instalments`;
  const addInstalment = (browser: Browser, transactionId: string, positionId: string, amountInput: string, dueDate = FUTURE) =>
    browser.post(instalmentPath(transactionId, positionId)).send({ amountInput, dueDate });
  const detail = async (browser: Browser, transactionId: string) => (await browser.get(`/transactions/${transactionId}`).expect(200)).body;

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    roles = t.moduleRef.get(getModelToken(Role.name));
    transactions = t.moduleRef.get(getModelToken(Transaction.name));
    positions = t.moduleRef.get(getModelToken(Position.name));
    agreements = t.moduleRef.get(getModelToken(Agreement.name));
    milestones = t.moduleRef.get(getModelToken(Milestone.name));
    monitoringDates = t.moduleRef.get(getModelToken(MonitoringDate.name));
    instalments = t.moduleRef.get(getModelToken(Instalment.name));
    activity = t.moduleRef.get(getModelToken(ActivityRecord.name));
    passwordHash = await t.moduleRef.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    await Promise.all(
      [users, organizations, roles, transactions, positions, agreements, milestones, monitoringDates, instalments, activity].map((model) => model.init()),
    );
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all(
      [users, organizations, roles, transactions, positions, agreements, milestones, monitoringDates, instalments].map((model) =>
        (model as Model<unknown>).deleteMany({}),
      ),
    );
    await roles.create(SEEDED_ROLES.map((role) => ({ ...role })));
    const officerRole = (await roles.findOne({ code: RoleCode.MonitoringOfficer }))!;
    const reviewerRole = (await roles.findOne({ code: RoleCode.Reviewer }))!;
    vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    investorA = await organizations.create({ name: 'Investor A', domain: OrganizationDomain.Investor });
    investorB = await organizations.create({ name: 'Investor B', domain: OrganizationDomain.Investor });
    alpha = await organizations.create({ name: 'Alpha Commodities', domain: OrganizationDomain.Investee });
    const person = { lastName: 'Person', phoneNumber: '0000000000', passwordHash, status: UserStatus.Active };
    await users.create([
      { ...person, firstName: 'Olu', email: EMAIL.owner, _organizationId: vouchline._id, isOwner: true },
      { ...person, firstName: 'Tunde', email: EMAIL.officer, _organizationId: vouchline._id, _roleId: officerRole._id },
      { ...person, firstName: 'Ngozi', email: EMAIL.reviewer, _organizationId: vouchline._id, _roleId: reviewerRole._id },
      { ...person, firstName: 'Amaka', email: EMAIL.investorA, _organizationId: investorA._id, isOwner: true },
      { ...person, firstName: 'Femi', email: EMAIL.investorB, _organizationId: investorB._id, isOwner: true },
      { ...person, firstName: 'Musa', email: EMAIL.alpha, _organizationId: alpha._id, isOwner: true },
    ]);
  });

  describe('who can change a schedule', () => {
    it('lets the owner and the Monitoring Officer write, and refuses the Reviewer, investors, investees and signed-out callers', async () => {
      const { transactionId, positionA } = await setUp();
      const routes: [string, string][] = [
        ['post', `/transactions/${transactionId}/milestones`],
        ['post', `/transactions/${transactionId}/monitoring-dates`],
        ['post', instalmentPath(transactionId, positionA._id)],
        ['patch', `/transactions/${transactionId}/milestones/${new Types.ObjectId()}`],
        ['post', `/transactions/${transactionId}/milestones/${new Types.ObjectId()}/archive`],
      ];
      const call = (browser: ReturnType<TestApp['webAgent']>, [method, path]: [string, string]) =>
        (browser as unknown as Record<string, (path: string) => { send: (body: object) => Promise<{ status: number }> }>)[method]!(path).send({});
      for (const email of [EMAIL.reviewer, EMAIL.investorA, EMAIL.alpha]) {
        const browser = await signedIn(email);
        for (const route of routes) expect((await call(browser, route)).status, `${email} ${route.join(' ')}`).toBe(403);
      }
      for (const route of routes) expect((await call(t.webAgent(), route)).status).toBe(401);
      for (const email of [EMAIL.owner, EMAIL.officer]) {
        const browser = await signedIn(email);
        await browser.post(`/transactions/${transactionId}/monitoring-dates`).send({ scheduledDate: FUTURE }).expect(201);
      }
    });

    it('lets any staff member read the schedules through the transaction detail', async () => {
      const { officer, transactionId } = await setUp();
      await officer.post(`/transactions/${transactionId}/monitoring-dates`).send({ scheduledDate: FUTURE }).expect(201);
      const reviewer = await signedIn(EMAIL.reviewer);
      expect((await detail(reviewer, transactionId)).monitoringDates).toHaveLength(1);
    });
  });

  describe('milestones', () => {
    it('adds, changes and archives a milestone without deleting it', async () => {
      const { officer, transactionId } = await setUp();
      const path = `/transactions/${transactionId}/milestones`;
      const added = (await officer.post(path).send({ name: 'Harvest complete', kind: 'OTHER', dueDate: FUTURE }).expect(201)).body;
      expect(added).toMatchObject({ name: 'Harvest complete', kind: 'OTHER', dueDate: FUTURE, met: false, overdue: false });
      const changed = (await officer.patch(`${path}/${added._id}`).send({ version: added.version, name: 'Harvest done', dueDate: '2099-02-01T00:00:00.000Z' }).expect(200)).body;
      expect(changed).toMatchObject({ name: 'Harvest done', dueDate: '2099-02-01T00:00:00.000Z', version: added.version + 1 });
      expect((await officer.patch(`${path}/${added._id}`).send({ version: added.version, name: 'Old' }).expect(409)).body.code).toBe('STALE_RECORD');
      await officer.patch(`${path}/${added._id}`).send({ version: changed.version }).expect(400);
      await officer.post(`${path}/${added._id}/archive`).send({ version: changed.version }).expect(204);
      expect((await detail(officer, transactionId)).milestones).toEqual([]);
      expect(await milestones.countDocuments()).toBe(1);
      await officer.patch(`${path}/${added._id}`).send({ version: changed.version + 1, name: 'X' }).expect(404);
    });

    it('allows one live procurement and one live sale milestone per transaction, and any number of others', async () => {
      const { officer, transactionId } = await setUp();
      const path = `/transactions/${transactionId}/milestones`;
      const procurement = (await officer.post(path).send({ name: 'Buy', kind: 'PROCUREMENT', dueDate: PAST }).expect(201)).body;
      const second = await officer.post(path).send({ name: 'Buy again', kind: 'PROCUREMENT', dueDate: FUTURE }).expect(409);
      expect(second.body.message).toMatch(/already has a procurement milestone/);
      await officer.post(path).send({ name: 'Sell', kind: 'SALE', dueDate: FUTURE }).expect(201);
      expect((await officer.post(path).send({ name: 'Sell again', kind: 'SALE', dueDate: FUTURE }).expect(409)).body.message).toMatch(/sale milestone/);
      await officer.post(path).send({ name: 'Other 1', kind: 'OTHER', dueDate: FUTURE }).expect(201);
      await officer.post(path).send({ name: 'Other 2', kind: 'OTHER', dueDate: FUTURE }).expect(201);
      await officer.post(`${path}/${procurement._id}/archive`).send({ version: procurement.version }).expect(204);
      await officer.post(path).send({ name: 'Buy again', kind: 'PROCUREMENT', dueDate: FUTURE }).expect(201);
    });

    it('R22: a milestone past its due date reads as overdue, and one still ahead does not', async () => {
      const { officer, transactionId } = await setUp();
      const path = `/transactions/${transactionId}/milestones`;
      await officer.post(path).send({ name: 'Buy', kind: 'PROCUREMENT', dueDate: PAST }).expect(201);
      await officer.post(path).send({ name: 'Sell', kind: 'SALE', dueDate: FUTURE }).expect(201);
      const view = (await detail(officer, transactionId)).milestones as { kind: string; overdue: boolean }[];
      expect(view.map((item) => [item.kind, item.overdue])).toEqual([['PROCUREMENT', true], ['SALE', false]]);
    });

    it('R37: nothing in the routes marks a milestone met; it always reads "not met" until a report says so', async () => {
      const { officer, transactionId } = await setUp();
      const path = `/transactions/${transactionId}/milestones`;
      const added = (await officer.post(path).send({ name: 'Buy', kind: 'PROCUREMENT', dueDate: PAST }).expect(201)).body;
      const attempt = (await officer.patch(`${path}/${added._id}`).send({ version: added.version, met: true, name: 'Buy' }).expect(200)).body;
      expect(attempt.met).toBe(false);
      expect(await milestones.countDocuments({ met: { $exists: true } })).toBe(0);
    });

    it('refuses a due date before the start date, a date that is not midnight UTC, and an empty name', async () => {
      const { officer, transactionId } = await setUp();
      const path = `/transactions/${transactionId}/milestones`;
      await officer.post(path).send({ name: 'Early', kind: 'OTHER', dueDate: '2019-12-31T00:00:00.000Z' }).expect(400);
      await officer.post(path).send({ name: 'Time of day', kind: 'OTHER', dueDate: '2099-01-01T09:00:00.000Z' }).expect(400);
      await officer.post(path).send({ name: ' ', kind: 'OTHER', dueDate: FUTURE }).expect(400);
      await officer.post(path).send({ name: 'Odd kind', kind: 'MET', dueDate: FUTURE }).expect(400);
    });
  });

  describe('monitoring dates', () => {
    it('adds, moves and archives a visit, and flags a past visit as overdue (R38 display)', async () => {
      const { officer, transactionId } = await setUp();
      const path = `/transactions/${transactionId}/monitoring-dates`;
      const past = (await officer.post(path).send({ scheduledDate: PAST }).expect(201)).body;
      const future = (await officer.post(path).send({ scheduledDate: FUTURE }).expect(201)).body;
      expect([past.overdue, future.overdue]).toEqual([true, false]);
      expect([past.done, future.done]).toEqual([false, false]);
      const moved = (await officer.patch(`${path}/${future._id}`).send({ version: future.version, scheduledDate: '2099-03-01T00:00:00.000Z' }).expect(200)).body;
      expect(moved.scheduledDate).toBe('2099-03-01T00:00:00.000Z');
      expect((await officer.patch(`${path}/${future._id}`).send({ version: future.version, scheduledDate: FUTURE }).expect(409)).body.code).toBe('STALE_RECORD');
      await officer.post(`${path}/${past._id}/archive`).send({ version: past.version }).expect(204);
      expect((await detail(officer, transactionId)).monitoringDates).toHaveLength(1);
      expect(await monitoringDates.countDocuments()).toBe(2);
      await officer.post(path).send({ scheduledDate: '2019-01-01T00:00:00.000Z' }).expect(400); // before the start date
    });
  });

  describe('repayment instalments', () => {
    it('R23: records instalments per position, in due-date order, with nothing paid yet', async () => {
      const { officer, transactionId, positionA } = await setUp();
      await addInstalment(officer, transactionId, positionA._id, '80000000', FUTURE).expect(201);
      const first = (await addInstalment(officer, transactionId, positionA._id, '20000000', PAST).expect(201)).body;
      expect(first).toMatchObject({ amount: { amount: 2_000_000_000, currency: 'NGN' }, paid: { amount: 0 }, overdue: true });
      const view = await detail(officer, transactionId);
      const forA = view.positions.find((position: { _id: string }) => position._id === positionA._id);
      expect(forA.instalments.map((item: { amount: { amount: number } }) => item.amount.amount)).toEqual([2_000_000_000, 8_000_000_000]);
    });

    it('the instalments of a position never add up to more than its capital', async () => {
      const { officer, transactionId, positionA } = await setUp();
      await addInstalment(officer, transactionId, positionA._id, '20000000').expect(201);
      const rest = (await addInstalment(officer, transactionId, positionA._id, '80000000').expect(201)).body;
      expect(CAPITAL_KOBO).toBe(2_000_000_000 + 8_000_000_000);
      const over = await addInstalment(officer, transactionId, positionA._id, '0.01').expect(409);
      expect(over.body.code).toBe('INVALID_STATE');
      // Raising one instalment past what is left is refused too; lowering it frees room.
      await officer.patch(`${instalmentPath(transactionId, positionA._id)}/${rest._id}`).send({ version: rest.version, amountInput: '80000000.01' }).expect(409);
      const lowered = (await officer.patch(`${instalmentPath(transactionId, positionA._id)}/${rest._id}`).send({ version: rest.version, amountInput: '70000000' }).expect(200)).body;
      expect(lowered.amount.amount).toBe(7_000_000_000);
      await addInstalment(officer, transactionId, positionA._id, '10000000').expect(201);
    });

    it('refuses two simultaneous instalments that would not fit together', async () => {
      const { officer, transactionId, positionA } = await setUp();
      const results = await Promise.all([
        addInstalment(officer, transactionId, positionA._id, '60000000'),
        addInstalment(officer, transactionId, positionA._id, '60000000'),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      expect(await instalments.countDocuments()).toBe(1);
    });

    it('archives an instalment, keeps its record, and frees its amount', async () => {
      const { officer, transactionId, positionA } = await setUp();
      const added = (await addInstalment(officer, transactionId, positionA._id, '100000000').expect(201)).body;
      await addInstalment(officer, transactionId, positionA._id, '1').expect(409);
      await officer.post(`${instalmentPath(transactionId, positionA._id)}/${added._id}/archive`).send({ version: added.version }).expect(204);
      expect(await instalments.countDocuments()).toBe(1);
      await addInstalment(officer, transactionId, positionA._id, '100000000').expect(201);
    });

    it('a position\'s capital cannot be lowered below what is scheduled, and the start date cannot pass a scheduled date', async () => {
      const { officer, transactionId, positionA } = await setUp();
      await addInstalment(officer, transactionId, positionA._id, '60000000', PAST).expect(201);
      const lower = await officer.patch(`/transactions/${transactionId}/positions/${positionA._id}`).send({ version: positionA.version, capitalInput: '50000000' }).expect(409);
      expect(lower.body.message).toMatch(/cannot be lower/);
      await officer.patch(`/transactions/${transactionId}/positions/${positionA._id}`).send({ version: positionA.version, capitalInput: '70000000' }).expect(200);
      const current = await detail(officer, transactionId);
      const later = await officer.patch(`/transactions/${transactionId}`).send({ version: current.version, startDate: '2021-01-01T00:00:00.000Z' }).expect(409);
      expect(later.body.message).toMatch(/start date/);
      await officer.patch(`/transactions/${transactionId}`).send({ version: current.version, startDate: '2019-01-01T00:00:00.000Z' }).expect(200);
    });

    it('refuses a due date before the start date and an amount of zero or with too many decimals', async () => {
      const { officer, transactionId, positionA } = await setUp();
      await addInstalment(officer, transactionId, positionA._id, '1000', '2019-12-31T00:00:00.000Z').expect(400);
      await addInstalment(officer, transactionId, positionA._id, '0').expect(400);
      await addInstalment(officer, transactionId, positionA._id, '10.123').expect(400);
      await addInstalment(officer, transactionId, positionA._id, '-5').expect(400);
    });

    it('R6: an instalment under another transaction\'s position, or a made-up id, is not found', async () => {
      const { officer, transactionId, positionA } = await setUp();
      const other = (await officer
        .post('/transactions')
        .send({ _investeeOrganizationId: idOf(alpha), activity: 'Other', commodity: 'SOYBEANS', startDate: START, expectedVolumeInput: '1', expectedVolumeUnit: 'TONNE', procurementPriceInput: '1', projectedSellingPriceInput: '2' })
        .expect(201)).body;
      expect((await addInstalment(officer, other._id, positionA._id, '1000').expect(404)).body).toEqual(NOT_FOUND);
      expect((await addInstalment(officer, transactionId, new Types.ObjectId().toHexString(), '1000').expect(404)).body).toEqual(NOT_FOUND);
      expect((await addInstalment(officer, 'not-an-id', positionA._id, '1000').expect(404)).body).toEqual(NOT_FOUND);
    });
  });

  describe('closed, archived and recorded', () => {
    it('refuses every schedule change on a closed or archived transaction', async () => {
      const { officer, transactionId, positionA } = await setUp();
      for (const change of [{ status: TransactionStatus.Closed }, { status: TransactionStatus.Active, archivedDateTime: new Date() }]) {
        await transactions.updateOne({ _id: transactionId }, change);
        expect((await officer.post(`/transactions/${transactionId}/milestones`).send({ name: 'X', kind: 'OTHER', dueDate: FUTURE })).status).toBe(409);
        expect((await officer.post(`/transactions/${transactionId}/monitoring-dates`).send({ scheduledDate: FUTURE })).status).toBe(409);
        expect((await addInstalment(officer, transactionId, positionA._id, '1000')).status).toBe(409);
      }
    });

    it('records each change in the history, tied to the transaction', async () => {
      const { officer, owner, transactionId, positionA } = await setUp();
      const milestone = (await officer.post(`/transactions/${transactionId}/milestones`).send({ name: 'Buy', kind: 'OTHER', dueDate: FUTURE }).expect(201)).body;
      await officer.post(`/transactions/${transactionId}/milestones/${milestone._id}/archive`).send({ version: milestone.version }).expect(204);
      const visit = (await officer.post(`/transactions/${transactionId}/monitoring-dates`).send({ scheduledDate: FUTURE }).expect(201)).body;
      await officer.patch(`/transactions/${transactionId}/monitoring-dates/${visit._id}`).send({ version: visit.version, scheduledDate: PAST }).expect(200);
      await addInstalment(officer, transactionId, positionA._id, '1000').expect(201);
      const history = await owner.get(`/activity?_transactionId=${transactionId}&limit=100`).expect(200);
      const actions = history.body.items.map((item: { action: string }) => item.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          ActivityAction.MilestoneAdded,
          ActivityAction.MilestoneArchived,
          ActivityAction.MonitoringDateAdded,
          ActivityAction.MonitoringDateUpdated,
          ActivityAction.InstalmentAdded,
        ]),
      );
    });
  });

  describe('what each portal shows', () => {
    it('R1: an investor sees the transaction\'s plan and only its own instalments', async () => {
      const { officer, transactionId, positionA, positionB } = await setUp();
      await officer.post(`/transactions/${transactionId}/milestones`).send({ name: 'Buy', kind: 'PROCUREMENT', dueDate: PAST }).expect(201);
      await officer.post(`/transactions/${transactionId}/monitoring-dates`).send({ scheduledDate: FUTURE }).expect(201);
      await addInstalment(officer, transactionId, positionA._id, '10000000', PAST).expect(201);
      await addInstalment(officer, transactionId, positionB._id, '12345678', FUTURE).expect(201);
      const browser = await signedIn(EMAIL.investorB);
      const body = (await browser.get(`/portfolio/transactions/${transactionId}`).expect(200)).body;
      expect(body.milestones).toHaveLength(1);
      expect(body.monitoringDates).toHaveLength(1);
      expect(body.positions).toHaveLength(1);
      expect(body.positions[0].instalments.map((item: { amount: { amount: number } }) => item.amount.amount)).toEqual([1_234_567_800]);
      expect(JSON.stringify(body)).not.toContain('1000000000');
    });

    it('R2: an investee sees the plan and every investor\'s instalments on its own transaction, and no other investee\'s', async () => {
      const { officer, transactionId, positionA, positionB } = await setUp();
      await addInstalment(officer, transactionId, positionA._id, '10000000', PAST).expect(201);
      await addInstalment(officer, transactionId, positionB._id, '12345678', FUTURE).expect(201);
      const browser = await signedIn(EMAIL.alpha);
      const body = (await browser.get(`/my/transactions/${transactionId}`).expect(200)).body;
      const counts = body.positions.map((position: { instalments: unknown[] }) => position.instalments.length);
      expect(counts).toEqual([1, 1]);
      const other = await organizations.create({ name: 'Other Investee', domain: OrganizationDomain.Investee });
      await users.create({ firstName: 'Z', lastName: 'Z', phoneNumber: '0', passwordHash, status: UserStatus.Active, email: 'z@investee.test', _organizationId: other._id, isOwner: true });
      expect(((await (await signedIn('z@investee.test')).get(`/my/transactions/${transactionId}`).expect(404)).body)).toEqual(NOT_FOUND);
    });
  });
});
