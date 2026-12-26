import { ModulesContainer } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_DOMAIN_KEY } from '../src/auth/access/portal-only.decorator.js';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { AgreementsController } from '../src/domains/transactions/agreements.controller.js';
import { MyTransactionsController, PortfolioController } from '../src/domains/transactions/portal.controllers.js';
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
const START = '2026-09-27T00:00:00.000Z';

describe('access agreements and what investors and investees see (R1 to R4, R6)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let roles: Model<RoleDocument>;
  let transactions: Model<TransactionDocument>;
  let positions: Model<PositionDocument>;
  let agreements: Model<AgreementDocument>;
  let activity: Model<ActivityRecordDocument>;
  let passwordHash: string;
  let vouchline: OrganizationDocument;
  let investorA: OrganizationDocument;
  let investorB: OrganizationDocument;
  let alpha: OrganizationDocument;
  let horizon: OrganizationDocument;

  const EMAIL = {
    owner: 'owner@vouchline.test',
    officer: 'officer@vouchline.test',
    reviewer: 'reviewer@vouchline.test',
    investorA: 'a@investor.test',
    investorB: 'b@investor.test',
    alpha: 'alpha@investee.test',
    horizon: 'horizon@investee.test',
  } as const;

  const signedIn = async (email: string) => {
    const browser = t.webAgent();
    await browser.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return browser;
  };
  type Browser = Awaited<ReturnType<typeof signedIn>>;

  const idOf = (organization: OrganizationDocument) => organization._id.toHexString();

  /** A transaction as the Monitoring Officer would set it up. */
  async function createTransaction(browser: Browser, investee: OrganizationDocument, overrides = {}) {
    const response = await browser
      .post('/transactions')
      .send({
        _investeeOrganizationId: idOf(investee),
        activity: 'Sesame procurement and sale',
        commodity: 'SESAME',
        startDate: START,
        expectedVolumeInput: '100',
        expectedVolumeUnit: 'TONNE',
        procurementPriceInput: '1000000',
        projectedSellingPriceInput: '1250000',
        ...overrides,
      })
      .expect(201);
    return response.body as { _id: string; version: number };
  }

  const addPosition = (browser: Browser, transactionId: string, investor: OrganizationDocument, capitalInput: string) =>
    browser.post(`/transactions/${transactionId}/positions`).send({ _investorOrganizationId: idOf(investor), capitalInput }).expect(201);

  const addAgreement = (browser: Browser, transactionId: string, investor: OrganizationDocument, reference: string) =>
    browser.post(`/transactions/${transactionId}/agreements`).send({ _investorOrganizationId: idOf(investor), reference, startDate: START });

  /**
   * README sec. 6: Investor A has N100m in Alpha and N50m in Horizon; Investor B has N60m in Horizon.
   * Every investor holds an agreement for each of its positions.
   */
  async function sampleScenario() {
    const owner = await signedIn(EMAIL.owner);
    const alphaTransaction = await createTransaction(owner, alpha);
    const horizonTransaction = await createTransaction(owner, horizon, { commodity: 'SOYBEANS', activity: 'Soybean procurement and sale' });
    await addPosition(owner, alphaTransaction._id, investorA, '100000000');
    await addPosition(owner, horizonTransaction._id, investorA, '50000000');
    await addPosition(owner, horizonTransaction._id, investorB, '60000000');
    await addAgreement(owner, alphaTransaction._id, investorA, 'AGR-A-ALPHA').expect(201);
    await addAgreement(owner, horizonTransaction._id, investorA, 'AGR-A-HORIZON').expect(201);
    await addAgreement(owner, horizonTransaction._id, investorB, 'AGR-B-HORIZON').expect(201);
    return { owner, alphaTransaction, horizonTransaction };
  }

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    roles = t.moduleRef.get(getModelToken(Role.name));
    transactions = t.moduleRef.get(getModelToken(Transaction.name));
    positions = t.moduleRef.get(getModelToken(Position.name));
    agreements = t.moduleRef.get(getModelToken(Agreement.name));
    activity = t.moduleRef.get(getModelToken(ActivityRecord.name));
    passwordHash = await t.moduleRef.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    await Promise.all([
      users.init(),
      organizations.init(),
      roles.init(),
      transactions.init(),
      positions.init(),
      agreements.init(),
      activity.init(),
    ]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all([
      users.deleteMany({}),
      organizations.deleteMany({}),
      roles.deleteMany({}),
      transactions.deleteMany({}),
      positions.deleteMany({}),
      agreements.deleteMany({}),
    ]);
    await roles.create(SEEDED_ROLES.map((role) => ({ ...role })));
    const officerRole = (await roles.findOne({ code: RoleCode.MonitoringOfficer }))!;
    const reviewerRole = (await roles.findOne({ code: RoleCode.Reviewer }))!;
    vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    investorA = await organizations.create({ name: 'Investor A', domain: OrganizationDomain.Investor });
    investorB = await organizations.create({ name: 'Investor B', domain: OrganizationDomain.Investor });
    alpha = await organizations.create({ name: 'Alpha Commodities', domain: OrganizationDomain.Investee });
    horizon = await organizations.create({ name: 'Horizon Trading', domain: OrganizationDomain.Investee });
    const person = { lastName: 'Person', phoneNumber: '0000000000', passwordHash, status: UserStatus.Active };
    await users.create([
      { ...person, firstName: 'Olu', email: EMAIL.owner, _organizationId: vouchline._id, isOwner: true },
      { ...person, firstName: 'Tunde', email: EMAIL.officer, _organizationId: vouchline._id, _roleId: officerRole._id },
      { ...person, firstName: 'Ngozi', email: EMAIL.reviewer, _organizationId: vouchline._id, _roleId: reviewerRole._id },
      { ...person, firstName: 'Amaka', email: EMAIL.investorA, _organizationId: investorA._id, isOwner: true },
      { ...person, firstName: 'Femi', email: EMAIL.investorB, _organizationId: investorB._id, isOwner: true },
      { ...person, firstName: 'Musa', email: EMAIL.alpha, _organizationId: alpha._id, isOwner: true },
      { ...person, firstName: 'Chidinma', email: EMAIL.horizon, _organizationId: horizon._id, isOwner: true },
    ]);
  });

  describe('the agreement routes', () => {
    const someId = new Types.ObjectId().toHexString();
    const WRITES: [string, string][] = [
      ['post', `/transactions/${someId}/agreements`],
      ['patch', `/transactions/${someId}/agreements/${someId}`],
      ['post', `/transactions/${someId}/agreements/${someId}/archive`],
    ];
    const call = (browser: ReturnType<TestApp['webAgent']>, [method, path]: [string, string]) =>
      (browser as unknown as Record<string, (path: string) => { send: (body: object) => Promise<{ status: number }> }>)[method]!(path).send({});

    it('R4: investors and investees have no way to change or end an agreement', async () => {
      for (const email of [EMAIL.investorA, EMAIL.alpha]) {
        const browser = await signedIn(email);
        for (const route of [...WRITES, ['get', `/transactions/${someId}/agreements`] as [string, string]]) {
          const response = await call(browser, route);
          expect(response.status, `${email} ${route.join(' ')}`).toBe(403);
        }
      }
    });

    it('only the owner writes; the Monitoring Officer and Reviewer can read but not write', async () => {
      const { owner, alphaTransaction } = await sampleScenario();
      for (const email of [EMAIL.officer, EMAIL.reviewer]) {
        const browser = await signedIn(email);
        const read = await browser.get(`/transactions/${alphaTransaction._id}/agreements`).expect(200);
        expect(read.body).toHaveLength(1);
        for (const route of WRITES) expect((await call(browser, route)).status, `${email} ${route.join(' ')}`).toBe(403);
      }
      await owner.get(`/transactions/${alphaTransaction._id}/agreements`).expect(200);
      for (const route of WRITES) expect((await call(t.webAgent(), route)).status).toBe(401);
    });

    it('lists an agreement with the investor name, the reference and the start date', async () => {
      const { owner, alphaTransaction } = await sampleScenario();
      const list = await owner.get(`/transactions/${alphaTransaction._id}/agreements`).expect(200);
      expect(list.body).toEqual([
        expect.objectContaining({
          investorName: 'Investor A',
          reference: 'AGR-A-ALPHA',
          startDate: START,
          _investeeOrganizationId: idOf(alpha),
        }),
      ]);
    });

    it('the agreements controller is staff-only with owner-only writes, and the portals are marked by organization type', () => {
      const container = t.moduleRef.get(ModulesContainer);
      const metatypes = [...container.values()].flatMap((module) => [...module.controllers.values()]).map((wrapper) => wrapper.metatype);
      expect(metatypes).toEqual(expect.arrayContaining([AgreementsController, PortfolioController, MyTransactionsController]));
      expect(Reflect.getMetadata(PORTAL_DOMAIN_KEY, PortfolioController)).toBe(OrganizationDomain.Investor);
      expect(Reflect.getMetadata(PORTAL_DOMAIN_KEY, MyTransactionsController)).toBe(OrganizationDomain.Investee);
    });
  });

  describe('creating, changing and archiving an agreement (R4)', () => {
    it('needs a live position, an investor organization and an open transaction', async () => {
      const owner = await signedIn(EMAIL.owner);
      const created = await createTransaction(owner, alpha);
      const noPosition = await addAgreement(owner, created._id, investorA, 'REF-1').expect(409);
      expect(noPosition.body.code).toBe('INVALID_STATE');
      await addPosition(owner, created._id, investorA, '1000');
      for (const wrong of [alpha, vouchline]) {
        const response = await addAgreement(owner, created._id, wrong, 'REF-2').expect(404);
        expect(response.body).toEqual(NOT_FOUND);
      }
      await owner
        .post(`/transactions/${created._id}/agreements`)
        .send({ _investorOrganizationId: idOf(investorA), reference: ' ', startDate: START })
        .expect(400);
      await owner
        .post(`/transactions/${created._id}/agreements`)
        .send({ _investorOrganizationId: idOf(investorA), reference: 'REF-3', startDate: '2026-09-27T09:00:00.000Z' })
        .expect(400);
      await addAgreement(owner, created._id, investorA, 'REF-1').expect(201);
      await transactions.updateOne({ _id: created._id }, { status: TransactionStatus.Closed });
      await addAgreement(owner, created._id, investorB, 'REF-9').expect(409);
    });

    it('allows one live agreement per investor per transaction, and a reference once per investor ignoring case', async () => {
      const owner = await signedIn(EMAIL.owner);
      const one = await createTransaction(owner, alpha);
      const two = await createTransaction(owner, horizon);
      for (const transaction of [one, two]) {
        await addPosition(owner, transaction._id, investorA, '1000');
        await addPosition(owner, transaction._id, investorB, '2000');
      }
      await addAgreement(owner, one._id, investorA, 'Contract-1').expect(201);
      const sameTransaction = await addAgreement(owner, one._id, investorA, 'Contract-2').expect(409);
      expect(sameTransaction.body.message).toMatch(/already has an agreement for this transaction/);
      const sameReference = await addAgreement(owner, two._id, investorA, 'CONTRACT-1').expect(409);
      expect(sameReference.body.message).toMatch(/already has an agreement with this reference/);
      // Another investor may use the same reference, and so may the same investor once the first is archived.
      await addAgreement(owner, two._id, investorB, 'Contract-1').expect(201);
    });

    it('changes the reference and start date, refuses stale versions and clashes, and archives without deleting', async () => {
      const owner = await signedIn(EMAIL.owner);
      const created = await createTransaction(owner, alpha);
      await addPosition(owner, created._id, investorA, '1000');
      const agreement = (await addAgreement(owner, created._id, investorA, 'REF-1').expect(201)).body as { _id: string; version: number };
      const path = `/transactions/${created._id}/agreements/${agreement._id}`;

      const changed = await owner.patch(path).send({ version: agreement.version, reference: 'REF-1B', startDate: '2026-10-01T00:00:00.000Z' }).expect(200);
      expect(changed.body).toMatchObject({ reference: 'REF-1B', startDate: '2026-10-01T00:00:00.000Z', version: agreement.version + 1 });
      const stale = await owner.patch(path).send({ version: agreement.version, reference: 'OLD' }).expect(409);
      expect(stale.body.code).toBe('STALE_RECORD');
      await owner.patch(path).send({ version: changed.body.version }).expect(400);

      await owner.post(`${path}/archive`).send({ version: changed.body.version }).expect(204);
      expect(await agreements.countDocuments()).toBe(1); // archived, never deleted
      expect((await owner.get(`/transactions/${created._id}/agreements`).expect(200)).body).toEqual([]);
      await owner.patch(path).send({ version: changed.body.version + 1, reference: 'X' }).expect(404);
      // The reference is free again, and the investor can be given a new agreement.
      await addAgreement(owner, created._id, investorA, 'REF-1B').expect(201);
    });

    it('applies one of two simultaneous agreements for the same investor and refuses the other', async () => {
      const owner = await signedIn(EMAIL.owner);
      const created = await createTransaction(owner, alpha);
      await addPosition(owner, created._id, investorA, '1000');
      const results = await Promise.all([
        addAgreement(owner, created._id, investorA, 'RACE-1'),
        addAgreement(owner, created._id, investorA, 'RACE-2'),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      expect(await agreements.countDocuments()).toBe(1);
    });

    it('records who did what in the history, tied to the transaction', async () => {
      const owner = await signedIn(EMAIL.owner);
      const created = await createTransaction(owner, alpha);
      await addPosition(owner, created._id, investorA, '1000');
      const agreement = (await addAgreement(owner, created._id, investorA, 'REF-1').expect(201)).body as { _id: string; version: number };
      await owner.patch(`/transactions/${created._id}/agreements/${agreement._id}`).send({ version: agreement.version, reference: 'REF-2' }).expect(200);
      await owner.post(`/transactions/${created._id}/agreements/${agreement._id}/archive`).send({ version: agreement.version + 1 }).expect(204);
      const history = await owner.get(`/activity?_transactionId=${created._id}`).expect(200);
      const actions = history.body.items.map((item: { action: string }) => item.action);
      expect(actions).toEqual(
        expect.arrayContaining([ActivityAction.AgreementCreated, ActivityAction.AgreementUpdated, ActivityAction.AgreementArchived]),
      );
      const archived = history.body.items.find((item: { action: string }) => item.action === ActivityAction.AgreementArchived);
      expect(archived.targetOrganization.name).toBe('Investor A');
    });
  });

  describe('the investor portal (R1, R4, R6)', () => {
    it('R1: an investor sees only its own transactions, its own position and its own totals', async () => {
      await sampleScenario();
      const a = await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions').expect(200);
      expect(a.body.total).toBe(2);
      const horizonForA = a.body.items.find((item: { investeeName: string }) => item.investeeName === 'Horizon Trading');
      // Investor A holds N50m of Horizon's N110m: it must never see the N110m total.
      expect(horizonForA.totals.deployed.amount).toBe(5_000_000_000);
      expect(horizonForA.positionCount).toBe(1);
      expect(horizonForA.agreement.reference).toBe('AGR-A-HORIZON');

      // Searching and sorting stay inside what this investor may see.
      const searched = await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions?search=horizon').expect(200);
      expect(searched.body.items.map((item: { investeeName: string }) => item.investeeName)).toEqual(['Horizon Trading']);
      expect((await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions?sortBy=investee&sortDirection=desc').expect(200)).body.total).toBe(2);
      expect((await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions?sortBy=agreement')).status).toBe(400);

      const b = await (await signedIn(EMAIL.investorB)).get('/portfolio/transactions').expect(200);
      expect(b.body.total).toBe(1);
      expect(b.body.items[0].totals.deployed.amount).toBe(6_000_000_000);
      expect(b.body.items[0].agreement.reference).toBe('AGR-B-HORIZON');
    });

    it('R1: the detail shows only the investor\'s own position, never another investor\'s name or capital', async () => {
      const { horizonTransaction } = await sampleScenario();
      const browser = await signedIn(EMAIL.investorB);
      const detail = await browser.get(`/portfolio/transactions/${horizonTransaction._id}`).expect(200);
      expect(detail.body.positions).toHaveLength(1);
      expect(detail.body.positions[0]).toMatchObject({ investorName: 'Investor B', capital: { amount: 6_000_000_000 } });
      const text = JSON.stringify(detail.body);
      expect(text).not.toContain('Investor A');
      expect(text).not.toContain('AGR-A-HORIZON');
      expect(text).not.toContain('5000000000');
      expect(text).not.toContain('11000000000');
    });

    it('R6: a transaction without an agreement, or without a position, or a stranger\'s, is not found', async () => {
      const { owner, alphaTransaction, horizonTransaction } = await sampleScenario();
      const b = await signedIn(EMAIL.investorB);
      // Investor B has no position or agreement in Alpha's transaction.
      expect((await b.get(`/portfolio/transactions/${alphaTransaction._id}`).expect(404)).body).toEqual(NOT_FOUND);
      for (const id of [new Types.ObjectId().toHexString(), 'not-an-id']) {
        expect((await b.get(`/portfolio/transactions/${id}`).expect(404)).body).toEqual(NOT_FOUND);
      }
      // A position without an agreement grants nothing.
      const extra = await createTransaction(owner, alpha);
      await addPosition(owner, extra._id, investorB, '1000');
      await b.get(`/portfolio/transactions/${extra._id}`).expect(404);
      expect((await b.get('/portfolio/transactions').expect(200)).body.total).toBe(1);
      // An agreement does not grant access once the position is archived.
      const a = await signedIn(EMAIL.investorA);
      await a.get(`/portfolio/transactions/${horizonTransaction._id}`).expect(200);
      const position = await positions.findOne({ _transactionId: new Types.ObjectId(horizonTransaction._id), _investorOrganizationId: investorA._id });
      await owner
        .post(`/transactions/${horizonTransaction._id}/positions/${position!._id}/archive`)
        .send({ version: position!.__v })
        .expect(204);
      await a.get(`/portfolio/transactions/${horizonTransaction._id}`).expect(404);
    });

    it('R4: archiving an agreement removes access at once; a closed transaction stays readable', async () => {
      const { owner, alphaTransaction } = await sampleScenario();
      const a = await signedIn(EMAIL.investorA);
      await transactions.updateOne({ _id: alphaTransaction._id }, { status: TransactionStatus.Closed });
      const closed = await a.get(`/portfolio/transactions/${alphaTransaction._id}`).expect(200);
      expect(closed.body.status).toBe('CLOSED');
      // A closed transaction is read-only, so a mistaken agreement on it needs reopening first.
      await transactions.updateOne({ _id: alphaTransaction._id }, { status: TransactionStatus.Active });
      const [agreement] = (await owner.get(`/transactions/${alphaTransaction._id}/agreements`).expect(200)).body as { _id: string; version: number }[];
      await owner.post(`/transactions/${alphaTransaction._id}/agreements/${agreement!._id}/archive`).send({ version: agreement!.version }).expect(204);
      await a.get(`/portfolio/transactions/${alphaTransaction._id}`).expect(404);
      expect((await a.get('/portfolio/transactions').expect(200)).body.total).toBe(1);
    });

    it('an archived transaction is hidden from the investor', async () => {
      const { owner, alphaTransaction } = await sampleScenario();
      await owner.post(`/transactions/${alphaTransaction._id}/archive`).send({ version: alphaTransaction.version }).expect(204);
      const a = await signedIn(EMAIL.investorA);
      await a.get(`/portfolio/transactions/${alphaTransaction._id}`).expect(404);
      expect((await a.get('/portfolio/transactions').expect(200)).body.total).toBe(1);
    });

    it('pages by skip and limit with the total', async () => {
      await sampleScenario();
      const a = await signedIn(EMAIL.investorA);
      const page = await a.get('/portfolio/transactions?skip=1&limit=1').expect(200);
      expect(page.body).toMatchObject({ total: 2, skip: 1, limit: 1 });
      expect(page.body.items).toHaveLength(1);
      await a.get('/portfolio/transactions?limit=0').expect(400);
    });
  });

  describe('the investee portal (R2, R3, R6)', () => {
    it('R2: an investee sees only its own transactions', async () => {
      const { alphaTransaction, horizonTransaction } = await sampleScenario();
      const alphaOwner = await signedIn(EMAIL.alpha);
      const list = await alphaOwner.get('/my/transactions').expect(200);
      expect(list.body.items.map((item: { _id: string }) => item._id)).toEqual([alphaTransaction._id]);
      expect((await alphaOwner.get(`/my/transactions/${horizonTransaction._id}`).expect(404)).body).toEqual(NOT_FOUND);
      const horizonOwner = await signedIn(EMAIL.horizon);
      expect((await horizonOwner.get(`/my/transactions/${alphaTransaction._id}`).expect(404)).body).toEqual(NOT_FOUND);
      for (const id of [new Types.ObjectId().toHexString(), 'not-an-id']) {
        expect((await alphaOwner.get(`/my/transactions/${id}`).expect(404)).body).toEqual(NOT_FOUND);
      }
    });

    it('sees every investor position on its own transactions, with the totals calculated from them', async () => {
      const { horizonTransaction } = await sampleScenario();
      const browser = await signedIn(EMAIL.horizon);
      const detail = await browser.get(`/my/transactions/${horizonTransaction._id}`).expect(200);
      expect(detail.body.positions.map((position: { investorName: string }) => position.investorName).sort()).toEqual(['Investor A', 'Investor B']);
      expect(detail.body.totals.deployed.amount).toBe(11_000_000_000);
      expect(detail.body.totals.outstanding.amount).toBe(11_000_000_000);
    });

    it('R3: it sees which investors have access, by name and start date, without their references', async () => {
      const { owner, horizonTransaction } = await sampleScenario();
      const browser = await signedIn(EMAIL.horizon);
      const detail = await browser.get(`/my/transactions/${horizonTransaction._id}`).expect(200);
      expect(detail.body.investorsWithAccess.map((entry: { investorName: string }) => entry.investorName).sort()).toEqual(['Investor A', 'Investor B']);
      expect(detail.body.investorsWithAccess[0]).toEqual({
        _investorOrganizationId: expect.any(String),
        investorName: expect.any(String),
        startDate: START,
      });
      expect(JSON.stringify(detail.body)).not.toContain('AGR-');

      // A position without an agreement does not grant access, so the investor is not listed.
      const [agreementForB] = ((await owner.get(`/transactions/${horizonTransaction._id}/agreements`).expect(200)).body as {
        _id: string;
        version: number;
        investorName: string;
      }[]).filter((agreement) => agreement.investorName === 'Investor B');
      await owner.post(`/transactions/${horizonTransaction._id}/agreements/${agreementForB!._id}/archive`).send({ version: agreementForB!.version }).expect(204);
      const after = await browser.get(`/my/transactions/${horizonTransaction._id}`).expect(200);
      expect(after.body.investorsWithAccess.map((entry: { investorName: string }) => entry.investorName)).toEqual(['Investor A']);
    });

    it('has no way to change anything: the routes are reads only', async () => {
      const { alphaTransaction } = await sampleScenario();
      const browser = await signedIn(EMAIL.alpha);
      for (const method of ['post', 'patch', 'put', 'delete'] as const) {
        const response = await browser[method](`/my/transactions/${alphaTransaction._id}`).send({});
        expect(response.status, method).toBe(404);
      }
    });
  });

  describe('each portal is for its own organization type', () => {
    it('keeps investors out of the investee portal, investees out of the investor portal, and staff out of both', async () => {
      const { alphaTransaction } = await sampleScenario();
      const cases: [string, string, number][] = [
        [EMAIL.investorA, `/my/transactions/${alphaTransaction._id}`, 403],
        [EMAIL.investorA, '/my/transactions', 403],
        [EMAIL.alpha, `/portfolio/transactions/${alphaTransaction._id}`, 403],
        [EMAIL.alpha, '/portfolio/transactions', 403],
        [EMAIL.owner, '/portfolio/transactions', 403],
        [EMAIL.owner, '/my/transactions', 403],
        [EMAIL.officer, '/portfolio/transactions', 403],
      ];
      for (const [email, path, status] of cases) {
        const response = await (await signedIn(email)).get(path);
        expect(response.status, `${email} ${path}`).toBe(status);
      }
      expect((await t.webAgent().get('/portfolio/transactions')).status).toBe(401);
      expect((await t.webAgent().get('/my/transactions')).status).toBe(401);
    });
  });

  describe('portal summaries: totals calculated by the backend (R16, R19)', () => {
    it('R1: an investor summary adds up only its own positions, never another investor\'s', async () => {
      await sampleScenario();
      const a = (await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions/summary').expect(200)).body;
      expect(a).toMatchObject({ transactionCount: 2, totals: { deployed: { amount: 15_000_000_000 }, repaid: { amount: 0 }, outstanding: { amount: 15_000_000_000 } } });
      const b = (await (await signedIn(EMAIL.investorB)).get('/portfolio/transactions/summary').expect(200)).body;
      expect(b).toMatchObject({ transactionCount: 1, totals: { deployed: { amount: 6_000_000_000 } } });
    });

    it('R1: a position without an agreement is left out of the investor summary', async () => {
      const { owner, alphaTransaction } = await sampleScenario();
      const [agreement] = (await owner.get(`/transactions/${alphaTransaction._id}/agreements`).expect(200)).body as { _id: string; version: number }[];
      await owner.post(`/transactions/${alphaTransaction._id}/agreements/${agreement!._id}/archive`).send({ version: agreement!.version }).expect(204);
      const a = (await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions/summary').expect(200)).body;
      expect(a).toMatchObject({ transactionCount: 1, totals: { deployed: { amount: 5_000_000_000 } } });
    });

    it('R2: an investee summary covers only its own transactions, with every investor position in them', async () => {
      await sampleScenario();
      const alphaSummary = (await (await signedIn(EMAIL.alpha)).get('/my/transactions/summary').expect(200)).body;
      expect(alphaSummary).toMatchObject({ transactionCount: 1, totals: { deployed: { amount: 10_000_000_000 } } });
      const horizonSummary = (await (await signedIn(EMAIL.horizon)).get('/my/transactions/summary').expect(200)).body;
      expect(horizonSummary).toMatchObject({ transactionCount: 1, totals: { deployed: { amount: 11_000_000_000 } } });
    });

    it('keeps each summary to its own portal and to signed-in users', async () => {
      await sampleScenario();
      expect((await (await signedIn(EMAIL.alpha)).get('/portfolio/transactions/summary')).status).toBe(403);
      expect((await (await signedIn(EMAIL.investorA)).get('/my/transactions/summary')).status).toBe(403);
      expect((await (await signedIn(EMAIL.owner)).get('/my/transactions/summary')).status).toBe(403);
      expect((await t.webAgent().get('/portfolio/transactions/summary')).status).toBe(401);
    });
  });
});
