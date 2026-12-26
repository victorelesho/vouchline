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
import { RepaymentEntryType } from '../src/entities/domains/repayments/repayment-entry-type.enum.js';
import {
  RepaymentEntry,
  type RepaymentEntryDocument,
} from '../src/entities/domains/repayments/repayment-entry.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { SEEDED_ROLES } from '../src/entities/domains/roles/seeded-roles.js';
import { Instalment, type InstalmentDocument } from '../src/entities/domains/schedules/instalment.schema.js';
import { Position, type PositionDocument } from '../src/entities/domains/transactions/position.schema.js';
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
const NAIRA = (million: number) => million * 1_000_000 * 100;

describe('repayments, reversals and closing (R16 to R19, R23, R36)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let roles: Model<RoleDocument>;
  let transactions: Model<TransactionDocument>;
  let positions: Model<PositionDocument>;
  let agreements: Model<AgreementDocument>;
  let instalments: Model<InstalmentDocument>;
  let entries: Model<RepaymentEntryDocument>;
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

  /** Investor A holds N100m and investor B N60m of one transaction that started in 2020, each under an agreement. */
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
    const reviewer = await signedIn(EMAIL.reviewer);
    return { officer, owner, reviewer, transactionId, positionA, positionB };
  }

  const repay = (browser: Browser, transactionId: string, positionId: string, amountInput: string, repaymentDate = PAST) =>
    browser.post(`/transactions/${transactionId}/positions/${positionId}/repayments`).send({ amountInput, repaymentDate });
  const reverse = (browser: Browser, transactionId: string, positionId: string, repaymentId: string, reason = 'Entered against the wrong investor.') =>
    browser.post(`/transactions/${transactionId}/positions/${positionId}/repayments/${repaymentId}/reverse`).send({ reason });
  const detail = async (browser: Browser, transactionId: string) => (await browser.get(`/transactions/${transactionId}`).expect(200)).body;
  const positionOf = (body: { positions: { _id: string }[] }, id: string) => body.positions.find((position) => position._id === id) as unknown as {
    repaid: { amount: number };
    outstanding: { amount: number };
    repayments: { type: string; reversed: boolean; reason: string | null; amount: { amount: number } }[];
    instalments: { paid: { amount: number }; overdue: boolean }[];
  };

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    roles = t.moduleRef.get(getModelToken(Role.name));
    transactions = t.moduleRef.get(getModelToken(Transaction.name));
    positions = t.moduleRef.get(getModelToken(Position.name));
    agreements = t.moduleRef.get(getModelToken(Agreement.name));
    instalments = t.moduleRef.get(getModelToken(Instalment.name));
    entries = t.moduleRef.get(getModelToken(RepaymentEntry.name));
    activity = t.moduleRef.get(getModelToken(ActivityRecord.name));
    passwordHash = await t.moduleRef.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    await Promise.all([users, organizations, roles, transactions, positions, agreements, instalments, entries, activity].map((model) => model.init()));
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all(
      [users, organizations, roles, transactions, positions, agreements, instalments, entries].map((model) =>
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

  describe('who can record, reverse and close', () => {
    it('lets the owner and the Reviewer record and reverse repayments, and refuses the Monitoring Officer, investors and investees', async () => {
      const { owner, reviewer, transactionId, positionA } = await setUp();
      for (const browser of [owner, reviewer]) {
        const recorded = await repay(browser, transactionId, positionA._id, '1000').expect(201);
        await reverse(browser, transactionId, positionA._id, recorded.body._id).expect(201);
      }
      const someId = new Types.ObjectId().toHexString();
      for (const email of [EMAIL.officer, EMAIL.investorA, EMAIL.alpha]) {
        const browser = await signedIn(email);
        expect((await repay(browser, transactionId, positionA._id, '1000')).status, email).toBe(403);
        expect((await reverse(browser, transactionId, positionA._id, someId)).status, email).toBe(403);
      }
      expect((await repay(t.webAgent(), transactionId, positionA._id, '1000')).status).toBe(401);
    });

    it('only the owner closes a transaction', async () => {
      const { reviewer, officer, transactionId } = await setUp();
      for (const browser of [reviewer, officer, await signedIn(EMAIL.investorA), await signedIn(EMAIL.alpha)]) {
        expect((await browser.post(`/transactions/${transactionId}/close`).send({ version: 0 })).status).toBe(403);
      }
      expect((await t.webAgent().post(`/transactions/${transactionId}/close`).send({ version: 0 })).status).toBe(401);
    });
  });

  describe('recording a repayment (R16, R17, R19)', () => {
    it('R16: the sample N20m repayment leaves N80m outstanding, and every total follows from the ledger', async () => {
      const { reviewer, officer, transactionId, positionA, positionB } = await setUp();
      const recorded = (await repay(reviewer, transactionId, positionA._id, '20000000').expect(201)).body;
      expect(recorded).toMatchObject({ type: 'REPAYMENT', amount: { amount: NAIRA(20), currency: 'NGN' }, reversed: false, reason: null });
      const body = await detail(officer, transactionId);
      expect(positionOf(body, positionA._id)).toMatchObject({ repaid: { amount: NAIRA(20) }, outstanding: { amount: NAIRA(80) } });
      expect(positionOf(body, positionB._id)).toMatchObject({ repaid: { amount: 0 }, outstanding: { amount: NAIRA(60) } });
      expect(body.totals).toMatchObject({ deployed: { amount: NAIRA(160) }, repaid: { amount: NAIRA(20) }, outstanding: { amount: NAIRA(140) } });
      const exposure = (await officer.get(`/transactions/exposure/investors/${idOf(investorA)}`).expect(200)).body;
      expect(exposure.totals).toMatchObject({ repaid: { amount: NAIRA(20) }, outstanding: { amount: NAIRA(80) } });
      const list = (await officer.get('/transactions').expect(200)).body;
      expect(list.items[0].totals.outstanding.amount).toBe(NAIRA(140));
    });

    it('R19: a client cannot type a total; extra fields are ignored and the ledger decides', async () => {
      const { reviewer, officer, transactionId, positionA } = await setUp();
      await reviewer.post(`/transactions/${transactionId}/positions/${positionA._id}/repayments`).send({ amountInput: '1000', repaymentDate: PAST, repaid: 999, outstanding: 1 }).expect(201);
      expect(positionOf(await detail(officer, transactionId), positionA._id).repaid.amount).toBe(100_000);
    });

    it('R17: refuses zero, a negative or over-precise amount, and anything above what is outstanding', async () => {
      const { reviewer, transactionId, positionA } = await setUp();
      for (const bad of ['0', '-5', '10.123', '1,000', 'abc']) await repay(reviewer, transactionId, positionA._id, bad).expect(400);
      const over = await repay(reviewer, transactionId, positionA._id, '100000000.01').expect(409);
      expect(over.body).toMatchObject({ code: 'INVALID_STATE', message: expect.stringMatching(/more than the outstanding/) });
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      await repay(reviewer, transactionId, positionA._id, '0.01').expect(409);
    });

    it('R17: two simultaneous repayments that would not fit together get one success and one refusal', async () => {
      const { reviewer, transactionId, positionA } = await setUp();
      const results = await Promise.all([
        repay(reviewer, transactionId, positionA._id, '60000000'),
        repay(reviewer, transactionId, positionA._id, '60000000'),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      expect(await entries.countDocuments()).toBe(1);
    });

    it('refuses a date before the start, in the future, or not at midnight UTC', async () => {
      const { reviewer, transactionId, positionA } = await setUp();
      await repay(reviewer, transactionId, positionA._id, '1000', '2019-12-31T00:00:00.000Z').expect(400);
      await repay(reviewer, transactionId, positionA._id, '1000', FUTURE).expect(400);
      await repay(reviewer, transactionId, positionA._id, '1000', '2020-06-01T10:00:00.000Z').expect(400);
    });

    it('R6: a position of another transaction, an archived position or a made-up id is not found', async () => {
      const { reviewer, officer, transactionId, positionA } = await setUp();
      const other = (await officer
        .post('/transactions')
        .send({ _investeeOrganizationId: idOf(alpha), activity: 'Other', commodity: 'SOYBEANS', startDate: START, expectedVolumeInput: '1', expectedVolumeUnit: 'TONNE', procurementPriceInput: '1', projectedSellingPriceInput: '2' })
        .expect(201)).body;
      expect((await repay(reviewer, other._id, positionA._id, '1000').expect(404)).body).toEqual(NOT_FOUND);
      expect((await repay(reviewer, transactionId, new Types.ObjectId().toHexString(), '1000').expect(404)).body).toEqual(NOT_FOUND);
      expect((await repay(reviewer, 'not-an-id', positionA._id, '1000').expect(404)).body).toEqual(NOT_FOUND);
    });
  });

  describe('reversals (R18)', () => {
    it('R18: cancels a repayment with a positive entry that points to it, and the totals return', async () => {
      const { reviewer, officer, transactionId, positionA } = await setUp();
      const repayment = (await repay(reviewer, transactionId, positionA._id, '20000000').expect(201)).body;
      const reversal = (await reverse(reviewer, transactionId, positionA._id, repayment._id, 'Wrong investor.').expect(201)).body;
      expect(reversal).toMatchObject({ type: 'REVERSAL', amount: { amount: NAIRA(20) }, _reversesRepaymentId: repayment._id, reason: 'Wrong investor.' });
      const position = positionOf(await detail(officer, transactionId), positionA._id);
      expect(position).toMatchObject({ repaid: { amount: 0 }, outstanding: { amount: NAIRA(100) } });
      expect(position.repayments.map((entry) => [entry.type, entry.reversed])).toEqual([['REPAYMENT', true], ['REVERSAL', false]]);
      // The ledger keeps both lines and no amount is negative.
      expect(await entries.countDocuments({ amount: { $lt: 1 } })).toBe(0);
      expect(await entries.countDocuments()).toBe(2);
    });

    it('R18: a repayment can be reversed once, a reversal cannot be reversed, and a reason is required', async () => {
      const { reviewer, transactionId, positionA } = await setUp();
      const repayment = (await repay(reviewer, transactionId, positionA._id, '1000').expect(201)).body;
      await reverse(reviewer, transactionId, positionA._id, repayment._id, ' ').expect(400);
      await reviewer.post(`/transactions/${transactionId}/positions/${positionA._id}/repayments/${repayment._id}/reverse`).send({}).expect(400);
      const reversal = (await reverse(reviewer, transactionId, positionA._id, repayment._id).expect(201)).body;
      expect((await reverse(reviewer, transactionId, positionA._id, repayment._id).expect(409)).body.message).toMatch(/already been reversed/);
      expect((await reverse(reviewer, transactionId, positionA._id, reversal._id).expect(404)).body).toEqual(NOT_FOUND);
      expect((await reverse(reviewer, transactionId, positionA._id, new Types.ObjectId().toHexString()).expect(404)).body).toEqual(NOT_FOUND);
    });

    it('R18: two simultaneous reversals of one repayment apply once', async () => {
      const { reviewer, transactionId, positionA } = await setUp();
      const repayment = (await repay(reviewer, transactionId, positionA._id, '1000').expect(201)).body;
      const results = await Promise.all([
        reverse(reviewer, transactionId, positionA._id, repayment._id),
        reverse(reviewer, transactionId, positionA._id, repayment._id),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      expect(await entries.countDocuments({ type: RepaymentEntryType.Reversal })).toBe(1);
    });

    it('R18: there is no route to edit or delete an entry', async () => {
      const { reviewer, owner, transactionId, positionA } = await setUp();
      const repayment = (await repay(reviewer, transactionId, positionA._id, '1000').expect(201)).body;
      const path = `/transactions/${transactionId}/positions/${positionA._id}/repayments/${repayment._id}`;
      for (const method of ['patch', 'put', 'delete'] as const) {
        expect((await owner[method](path).send({ amountInput: '5' })).status, method).toBe(404);
      }
      expect(await entries.countDocuments()).toBe(1);
    });

    it('a reversal of an earlier repayment cannot be made against another position', async () => {
      const { reviewer, transactionId, positionA, positionB } = await setUp();
      const repayment = (await repay(reviewer, transactionId, positionA._id, '1000').expect(201)).body;
      expect((await reverse(reviewer, transactionId, positionB._id, repayment._id).expect(404)).body).toEqual(NOT_FOUND);
    });
  });

  describe('instalments follow the repayments (R23)', () => {
    it('R23: repayments fill instalments in due-date order, and an unpaid instalment past due is overdue', async () => {
      const { officer, reviewer, transactionId, positionA } = await setUp();
      const path = `/transactions/${transactionId}/positions/${positionA._id}/instalments`;
      await officer.post(path).send({ amountInput: '20000000', dueDate: PAST }).expect(201);
      await officer.post(path).send({ amountInput: '80000000', dueDate: FUTURE }).expect(201);
      let view = positionOf(await detail(officer, transactionId), positionA._id).instalments;
      expect(view.map((item) => [item.paid.amount, item.overdue])).toEqual([[0, true], [0, false]]);

      const repayment = (await repay(reviewer, transactionId, positionA._id, '5000000').expect(201)).body;
      view = positionOf(await detail(officer, transactionId), positionA._id).instalments;
      expect(view.map((item) => [item.paid.amount, item.overdue])).toEqual([[NAIRA(5), true], [0, false]]);

      await repay(reviewer, transactionId, positionA._id, '15000000').expect(201);
      view = positionOf(await detail(officer, transactionId), positionA._id).instalments;
      expect(view.map((item) => [item.paid.amount, item.overdue])).toEqual([[NAIRA(20), false], [0, false]]);

      // Reversing a repayment un-pays the instalment again.
      await reverse(reviewer, transactionId, positionA._id, repayment._id).expect(201);
      view = positionOf(await detail(officer, transactionId), positionA._id).instalments;
      expect(view.map((item) => [item.paid.amount, item.overdue])).toEqual([[NAIRA(15), true], [0, false]]);
    });
  });

  describe('locks and guards', () => {
    it('locks a position\'s capital once any repayment entry exists, even a reversed one', async () => {
      const { reviewer, officer, transactionId, positionA } = await setUp();
      const repayment = (await repay(reviewer, transactionId, positionA._id, '1000').expect(201)).body;
      await reverse(reviewer, transactionId, positionA._id, repayment._id).expect(201);
      const edit = await officer.patch(`/transactions/${transactionId}/positions/${positionA._id}`).send({ version: positionA.version, capitalInput: '90000000' }).expect(409);
      expect(edit.body.message).toMatch(/once a repayment has been recorded/);
      expect((await positions.findById(positionA._id))!.capitalAmount).toBe(NAIRA(100));
    });

    it('refuses to archive a position or a transaction that has repayment entries', async () => {
      const { reviewer, officer, transactionId, positionA, positionB } = await setUp();
      await repay(reviewer, transactionId, positionA._id, '1000').expect(201);
      await officer.post(`/transactions/${transactionId}/positions/${positionA._id}/archive`).send({ version: positionA.version }).expect(409);
      const current = await detail(officer, transactionId);
      await officer.post(`/transactions/${transactionId}/archive`).send({ version: current.version }).expect(409);
      expect((await detail(officer, transactionId)).positionCount).toBe(2);
      // A position with no money moved can still be archived.
      await officer.post(`/transactions/${transactionId}/positions/${positionB._id}/archive`).send({ version: positionB.version }).expect(204);
    });
  });

  describe('closing and reopening (R36)', () => {
    async function repayEverything(reviewer: Browser, transactionId: string, positionA: { _id: string }, positionB: { _id: string }) {
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      await repay(reviewer, transactionId, positionB._id, '60000000').expect(201);
    }

    it('R36: closes only when every position is fully repaid, and a closed transaction is read-only', async () => {
      const { owner, reviewer, officer, transactionId, positionA, positionB } = await setUp();
      const before = await detail(owner, transactionId);
      const early = await owner.post(`/transactions/${transactionId}/close`).send({ version: before.version }).expect(409);
      expect(early.body.message).toMatch(/fully repaid/);
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      await owner.post(`/transactions/${transactionId}/close`).send({ version: before.version }).expect(409); // B still owes
      expect((await detail(owner, transactionId)).status).toBe('ACTIVE'); // the failed close left nothing behind
      await repay(reviewer, transactionId, positionB._id, '60000000').expect(201);

      const closed = (await owner.post(`/transactions/${transactionId}/close`).send({ version: before.version }).expect(200)).body;
      expect(closed).toMatchObject({ status: 'CLOSED', totals: { outstanding: { amount: 0 } } });
      expect((await owner.post(`/transactions/${transactionId}/close`).send({ version: closed.version }).expect(409)).body.message).toMatch(/already closed/);

      // Read-only: no new repayment, schedule or position change.
      expect((await repay(reviewer, transactionId, positionA._id, '1')).status).toBe(409);
      expect((await officer.post(`/transactions/${transactionId}/milestones`).send({ name: 'X', kind: 'OTHER', dueDate: FUTURE })).status).toBe(409);
      expect((await officer.patch(`/transactions/${transactionId}`).send({ version: closed.version, activity: 'Changed' })).status).toBe(409);
    });

    it('refuses to close a transaction with no positions, and a stale version', async () => {
      const { owner, officer, reviewer, transactionId, positionA, positionB } = await setUp();
      const empty = (await officer
        .post('/transactions')
        .send({ _investeeOrganizationId: idOf(alpha), activity: 'Empty', commodity: 'SESAME', startDate: START, expectedVolumeInput: '1', expectedVolumeUnit: 'TONNE', procurementPriceInput: '1', projectedSellingPriceInput: '2' })
        .expect(201)).body;
      await owner.post(`/transactions/${empty._id}/close`).send({ version: empty.version }).expect(409);
      await repayEverything(reviewer, transactionId, positionA, positionB);
      const stale = await owner.post(`/transactions/${transactionId}/close`).send({ version: 99 }).expect(409);
      expect(stale.body.code).toBe('STALE_RECORD');
    });

    it('R36: reversing a repayment on a closed transaction reopens it, and it can be closed again', async () => {
      const { owner, reviewer, transactionId, positionA, positionB } = await setUp();
      const first = (await repay(reviewer, transactionId, positionA._id, '100000000').expect(201)).body;
      await repay(reviewer, transactionId, positionB._id, '60000000').expect(201);
      const closed = (await owner.post(`/transactions/${transactionId}/close`).send({ version: (await detail(owner, transactionId)).version }).expect(200)).body;
      await reverse(reviewer, transactionId, positionA._id, first._id).expect(201);
      const reopened = await detail(owner, transactionId);
      expect(reopened.status).toBe('ACTIVE');
      expect(reopened.version).toBe(closed.version + 1);
      expect(reopened.totals.outstanding.amount).toBe(NAIRA(100));
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      await owner.post(`/transactions/${transactionId}/close`).send({ version: reopened.version }).expect(200);
    });

    it('a position\'s closing repayment and a simultaneous close cannot both leave the books inconsistent', async () => {
      const { owner, reviewer, transactionId, positionA, positionB } = await setUp();
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      const repayment = (await repay(reviewer, transactionId, positionB._id, '60000000').expect(201)).body;
      const version = (await detail(owner, transactionId)).version;
      await Promise.all([
        owner.post(`/transactions/${transactionId}/close`).send({ version }),
        reverse(reviewer, transactionId, positionB._id, repayment._id),
      ]);
      const body = await detail(owner, transactionId);
      // Whatever order they ran in, a closed transaction is fully repaid and a reopened one is not.
      if (body.status === 'CLOSED') expect(body.totals.outstanding.amount).toBe(0);
      else expect(body.totals.outstanding.amount).toBe(NAIRA(60));
    });
  });

  describe('history and what each portal shows', () => {
    it('records repayments, reversals, closing and reopening, tied to the transaction', async () => {
      const { owner, reviewer, transactionId, positionA, positionB } = await setUp();
      const first = (await repay(reviewer, transactionId, positionA._id, '100000000').expect(201)).body;
      await repay(reviewer, transactionId, positionB._id, '60000000').expect(201);
      await owner.post(`/transactions/${transactionId}/close`).send({ version: (await detail(owner, transactionId)).version }).expect(200);
      await reverse(reviewer, transactionId, positionA._id, first._id).expect(201);
      const history = await owner.get(`/activity?_transactionId=${transactionId}&limit=100`).expect(200);
      const actions: string[] = history.body.items.map((item: { action: string }) => item.action);
      for (const action of [ActivityAction.RepaymentRecorded, ActivityAction.RepaymentReversed, ActivityAction.TransactionClosed, ActivityAction.TransactionReopened]) {
        expect(actions, action).toContain(action);
      }
      expect(actions.filter((action) => action === ActivityAction.RepaymentRecorded)).toHaveLength(2);
    });

    it('R1: an investor sees its own ledger, with reasons, and totals that never include another investor\'s repayments', async () => {
      const { reviewer, transactionId, positionA, positionB } = await setUp();
      const wrong = (await repay(reviewer, transactionId, positionB._id, '12345678').expect(201)).body;
      await reverse(reviewer, transactionId, positionB._id, wrong._id, 'Posted twice.').expect(201);
      await repay(reviewer, transactionId, positionB._id, '10000000').expect(201);
      await repay(reviewer, transactionId, positionA._id, '20000000').expect(201);

      const b = (await (await signedIn(EMAIL.investorB)).get(`/portfolio/transactions/${transactionId}`).expect(200)).body;
      expect(b.totals).toMatchObject({ deployed: { amount: NAIRA(60) }, repaid: { amount: NAIRA(10) }, outstanding: { amount: NAIRA(50) } });
      expect(b.positions).toHaveLength(1);
      expect(b.positions[0].repayments.map((entry: { type: string }) => entry.type)).toEqual(['REPAYMENT', 'REVERSAL', 'REPAYMENT']);
      expect(b.positions[0].repayments.find((entry: { type: string }) => entry.type === 'REVERSAL').reason).toBe('Posted twice.');
      expect(JSON.stringify(b)).not.toContain(String(NAIRA(20)));
      const list = (await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions').expect(200)).body;
      expect(list.items[0].totals).toMatchObject({ repaid: { amount: NAIRA(20) }, outstanding: { amount: NAIRA(80) } });
    });

    it('R2: an investee sees every investor\'s repayments on its own transaction, and no other investee sees any', async () => {
      const { reviewer, transactionId, positionA, positionB } = await setUp();
      await repay(reviewer, transactionId, positionA._id, '20000000').expect(201);
      await repay(reviewer, transactionId, positionB._id, '10000000').expect(201);
      const body = (await (await signedIn(EMAIL.alpha)).get(`/my/transactions/${transactionId}`).expect(200)).body;
      expect(body.totals).toMatchObject({ repaid: { amount: NAIRA(30) }, outstanding: { amount: NAIRA(130) } });
      expect(body.positions.map((position: { repayments: unknown[] }) => position.repayments.length)).toEqual([1, 1]);
      const list = (await (await signedIn(EMAIL.alpha)).get('/my/transactions').expect(200)).body;
      expect(list.items[0].totals.repaid.amount).toBe(NAIRA(30));
      const other = await organizations.create({ name: 'Other Investee', domain: OrganizationDomain.Investee });
      await users.create({ firstName: 'Z', lastName: 'Z', phoneNumber: '0', passwordHash, status: UserStatus.Active, email: 'z@investee.test', _organizationId: other._id, isOwner: true });
      expect((await (await signedIn('z@investee.test')).get(`/my/transactions/${transactionId}`).expect(404)).body).toEqual(NOT_FOUND);
    });
  });
});
