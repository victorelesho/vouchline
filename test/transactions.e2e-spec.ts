import { ModulesContainer } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { INTERNAL_STAFF_ONLY_KEY } from '../src/auth/access/internal-staff-only.decorator.js';
import { REQUIRED_PERMISSION_KEY } from '../src/auth/access/requires-permission.decorator.js';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { ActivityAction } from '../src/entities/domains/activity/activity-action.enum.js';
import {
  ActivityRecord,
  type ActivityRecordDocument,
} from '../src/entities/domains/activity/activity-record.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { OrganizationStatus } from '../src/entities/domains/organizations/organization-status.enum.js';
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
import { TransactionsController } from '../src/domains/transactions/transactions.controller.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';

const PASSWORD = 'the-first-password-123';
const NOT_FOUND = { statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Not found.' };
const FORBIDDEN_CODE = 'FORBIDDEN';

describe('transactions and positions (R1, R2, R6, R15, R16, R19)', () => {
  let t: TestApp;
  let users: Model<UserDocument>;
  let organizations: Model<OrganizationDocument>;
  let roles: Model<RoleDocument>;
  let transactions: Model<TransactionDocument>;
  let positions: Model<PositionDocument>;
  let activity: Model<ActivityRecordDocument>;
  let passwordHash: string;
  let vouchline: OrganizationDocument;
  let investorA: OrganizationDocument;
  let investorB: OrganizationDocument;
  let alpha: OrganizationDocument;
  let horizon: OrganizationDocument;

  const EMAILS = {
    owner: 'owner@vouchline.test',
    officer: 'officer@vouchline.test',
    reviewer: 'reviewer@vouchline.test',
    investorA: 'a@investor.test',
    alpha: 'alpha@investee.test',
  } as const;

  const signedIn = async (email: string) => {
    const browser = t.webAgent();
    await browser.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return browser;
  };

  /** Alpha Commodities as in README sec. 6: 100 t of sesame at N1,000,000 a tonne, selling at N1,250,000. */
  const alphaBody = (overrides: Record<string, unknown> = {}) => ({
    _investeeOrganizationId: alpha._id.toHexString(),
    activity: 'Sesame procurement and sale',
    commodity: 'SESAME',
    startDate: '2026-09-27T00:00:00.000Z',
    expectedVolumeInput: '100',
    expectedVolumeUnit: 'TONNE',
    procurementPriceInput: '1000000',
    projectedSellingPriceInput: '1250000',
    ...overrides,
  });

  async function createTransaction(browser: Awaited<ReturnType<typeof signedIn>>, overrides = {}) {
    const response = await browser.post('/transactions').send(alphaBody(overrides)).expect(201);
    return response.body as { _id: string; version: number; positions: unknown[]; totals: Record<string, { amount: number }> };
  }

  beforeAll(async () => {
    t = await createTestApp();
    users = t.moduleRef.get(getModelToken(User.name));
    organizations = t.moduleRef.get(getModelToken(Organization.name));
    roles = t.moduleRef.get(getModelToken(Role.name));
    transactions = t.moduleRef.get(getModelToken(Transaction.name));
    positions = t.moduleRef.get(getModelToken(Position.name));
    activity = t.moduleRef.get(getModelToken(ActivityRecord.name));
    passwordHash = await t.moduleRef.get(PasswordHasher, { strict: false }).hash(PASSWORD);
    await Promise.all([
      users.init(),
      organizations.init(),
      roles.init(),
      transactions.init(),
      positions.init(),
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
      { ...person, firstName: 'Olu', email: EMAILS.owner, _organizationId: vouchline._id, isOwner: true },
      { ...person, firstName: 'Tunde', email: EMAILS.officer, _organizationId: vouchline._id, _roleId: officerRole._id },
      { ...person, firstName: 'Ngozi', email: EMAILS.reviewer, _organizationId: vouchline._id, _roleId: reviewerRole._id },
      { ...person, firstName: 'Amaka', email: EMAILS.investorA, _organizationId: investorA._id, isOwner: true },
      { ...person, firstName: 'Musa', email: EMAILS.alpha, _organizationId: alpha._id, isOwner: true },
    ]);
  });

  describe('who can reach what (R1, R2, R6)', () => {
    const someId = new Types.ObjectId().toHexString();
    const READS: [string, string][] = [
      ['get', '/transactions'],
      ['get', `/transactions/${someId}`],
      ['get', `/transactions/exposure/investors/${someId}`],
    ];
    const WRITES: [string, string][] = [
      ['post', '/transactions'],
      ['patch', `/transactions/${someId}`],
      ['post', `/transactions/${someId}/archive`],
      ['post', `/transactions/${someId}/positions`],
      ['patch', `/transactions/${someId}/positions/${someId}`],
      ['post', `/transactions/${someId}/positions/${someId}/archive`],
    ];
    const call = (browser: ReturnType<TestApp['webAgent']>, [method, path]: [string, string]) =>
      (browser as unknown as Record<string, (path: string) => { send: (body: object) => Promise<{ status: number; body: { code?: string } }> }>)[
        method
      ]!(path).send({});

    it('R1, R2: investor and investee users cannot reach any transaction route', async () => {
      for (const email of [EMAILS.investorA, EMAILS.alpha]) {
        const browser = await signedIn(email);
        for (const route of [...READS, ...WRITES]) {
          const response = await call(browser, route);
          expect(response.status, `${email} ${route.join(' ')}`).toBe(403);
          expect(response.body.code).toBe(FORBIDDEN_CODE);
        }
      }
    });

    it('refuses every transaction route without a session', async () => {
      for (const route of [...READS, ...WRITES]) {
        const response = await call(t.webAgent(), route);
        expect(response.status, route.join(' ')).toBe(401);
      }
    });

    it('lets the Reviewer read but not change (README: Create and edit transactions is Owner and Monitoring Officer)', async () => {
      const owner = await signedIn(EMAILS.owner);
      await createTransaction(owner);
      const reviewer = await signedIn(EMAILS.reviewer);
      await reviewer.get('/transactions').expect(200);
      for (const route of WRITES) {
        const response = await call(reviewer, route);
        expect(response.status, route.join(' ')).toBe(403);
      }
    });

    it('lets the Monitoring Officer and the owner create and edit', async () => {
      for (const email of [EMAILS.officer, EMAILS.owner]) {
        const browser = await signedIn(email);
        const created = await createTransaction(browser);
        await browser.patch(`/transactions/${created._id}`).send({ version: created.version, activity: 'Edited' }).expect(200);
      }
    });

    it('R6: an unknown or malformed transaction id looks the same as a missing one', async () => {
      const owner = await signedIn(EMAILS.owner);
      for (const id of [someId, 'not-an-id']) {
        const response = await owner.get(`/transactions/${id}`).expect(404);
        expect(response.body).toEqual(NOT_FOUND);
      }
    });

    it('marks every route of the controller as staff-only or permission-gated', () => {
      const modules = [...t.moduleRef.get(ModulesContainer).values()];
      const controller = modules
        .flatMap((module) => [...module.controllers.values()])
        .find((wrapper) => wrapper.metatype === TransactionsController)!;
      expect(Reflect.getMetadata(INTERNAL_STAFF_ONLY_KEY, TransactionsController)).toBe(true);
      const prototype = (controller.metatype as typeof TransactionsController).prototype as unknown as Record<string, unknown>;
      const gated = Object.getOwnPropertyNames(prototype)
        .filter((name) => name !== 'constructor')
        .filter((name) => Reflect.getMetadata(REQUIRED_PERMISSION_KEY, prototype[name] as object) === 'transaction.manage');
      expect(gated.sort()).toEqual(['addPosition', 'archive', 'archivePosition', 'create', 'update', 'updatePosition']);
    });
  });

  describe('creating and reading a transaction (README sec. 6, R19)', () => {
    it('stores the sample Alpha transaction exactly and calculates totals, never taking them from the client', async () => {
      const officer = await signedIn(EMAILS.officer);
      const response = await officer
        .post('/transactions')
        .send({ ...alphaBody(), totals: { deployed: { amount: 1, currency: 'NGN' } }, status: 'CLOSED' })
        .expect(201);
      expect(response.body).toMatchObject({
        investeeName: 'Alpha Commodities',
        commodity: 'SESAME',
        commodityName: 'Sesame',
        status: TransactionStatus.Active,
        archived: false,
        expectedVolume: { quantity: 100_000, unit: 'KILOGRAM' },
        procurementPrice: { amount: 100_000_000, currency: 'NGN' },
        projectedSellingPrice: { amount: 125_000_000, currency: 'NGN' },
        shortfallThresholdBasisPoints: 1000,
        startDate: '2026-09-27T00:00:00.000Z',
        positionCount: 0,
        totals: {
          deployed: { amount: 0, currency: 'NGN' },
          repaid: { amount: 0, currency: 'NGN' },
          outstanding: { amount: 0, currency: 'NGN' },
        },
      });
    });

    it('reads tonnes and kilograms to the same stored volume', async () => {
      const owner = await signedIn(EMAILS.owner);
      const inTonnes = await createTransaction(owner, { expectedVolumeInput: '80.5', expectedVolumeUnit: 'TONNE' });
      const inKilograms = await createTransaction(owner, { expectedVolumeInput: '80500', expectedVolumeUnit: 'KILOGRAM' });
      const [a, b] = await Promise.all([
        owner.get(`/transactions/${inTonnes._id}`).expect(200),
        owner.get(`/transactions/${inKilograms._id}`).expect(200),
      ]);
      expect(a.body.expectedVolume).toEqual({ quantity: 80_500, unit: 'KILOGRAM' });
      expect(b.body.expectedVolume).toEqual(a.body.expectedVolume);
    });

    it.each([
      ['more decimals than naira allows', { procurementPriceInput: '1000000.001' }],
      ['a thousands separator', { projectedSellingPriceInput: '1,250,000' }],
      ['a negative price', { procurementPriceInput: '-5' }],
      ['a zero price', { procurementPriceInput: '0' }],
      ['an exponent', { procurementPriceInput: '1e6' }],
      ['a zero volume', { expectedVolumeInput: '0' }],
      ['more volume decimals than a tonne allows', { expectedVolumeInput: '1.0005' }],
      ['a fractional kilogram', { expectedVolumeInput: '1.5', expectedVolumeUnit: 'KILOGRAM' }],
      ['an unknown unit', { expectedVolumeUnit: 'POUND' }],
      ['an unknown commodity', { commodity: 'GOLD' }],
      ['a start time that is not midnight UTC', { startDate: '2026-09-27T10:00:00.000Z' }],
      ['an amount above what can be held exactly', { procurementPriceInput: '90071992547409.92' }],
      ['a threshold above 100%', { shortfallThresholdBasisPoints: 10_001 }],
    ])('R19: refuses %s and saves nothing', async (_label, overrides) => {
      const owner = await signedIn(EMAILS.owner);
      await owner.post('/transactions').send(alphaBody(overrides)).expect(400);
      expect(await transactions.countDocuments()).toBe(0);
    });

    it('only an active investee organization can own a transaction', async () => {
      const owner = await signedIn(EMAILS.owner);
      for (const wrong of [investorA._id.toHexString(), vouchline._id.toHexString(), new Types.ObjectId().toHexString()]) {
        const response = await owner.post('/transactions').send(alphaBody({ _investeeOrganizationId: wrong })).expect(404);
        expect(response.body).toEqual(NOT_FOUND);
      }
      await organizations.updateOne({ _id: alpha._id }, { status: 'ARCHIVED' });
      await owner.post('/transactions').send(alphaBody()).expect(409);
    });

    it('lists newest first, filters by investee, commodity and investor, and pages by skip and limit', async () => {
      const owner = await signedIn(EMAILS.owner);
      const first = await createTransaction(owner, { startDate: '2026-01-01T00:00:00.000Z' });
      await createTransaction(owner, {
        _investeeOrganizationId: horizon._id.toHexString(),
        commodity: 'SOYBEANS',
        startDate: '2026-06-01T00:00:00.000Z',
      });
      await owner
        .post(`/transactions/${first._id}/positions`)
        .send({ _investorOrganizationId: investorA._id.toHexString(), capitalInput: '100000000' })
        .expect(201);

      const all = await owner.get('/transactions').expect(200);
      expect(all.body.total).toBe(2);
      expect(all.body.items.map((item: { commodity: string }) => item.commodity)).toEqual(['SOYBEANS', 'SESAME']);
      const byInvestee = await owner.get(`/transactions?_investeeOrganizationId=${alpha._id.toHexString()}`).expect(200);
      expect(byInvestee.body.items).toHaveLength(1);
      const byCommodity = await owner.get('/transactions?commodity=SOYBEANS').expect(200);
      expect(byCommodity.body.items[0].investeeName).toBe('Horizon Trading');
      const byInvestor = await owner.get(`/transactions?_investorOrganizationId=${investorA._id.toHexString()}`).expect(200);
      expect(byInvestor.body.items.map((item: { _id: string }) => item._id)).toEqual([first._id]);
      const page = await owner.get('/transactions?skip=1&limit=1').expect(200);
      expect(page.body).toMatchObject({ total: 2, skip: 1, limit: 1 });
      expect(page.body.items).toHaveLength(1);
    });

    it('finds transactions by typed text and sorts by the columns the list allows, refusing any other', async () => {
      const owner = await signedIn(EMAILS.owner);
      await createTransaction(owner, { startDate: '2026-01-01T00:00:00.000Z' });
      await createTransaction(owner, { _investeeOrganizationId: horizon._id.toHexString(), commodity: 'SOYBEANS', startDate: '2026-06-01T00:00:00.000Z' });
      const names = (body: { items: { investeeName: string }[] }) => body.items.map((item) => item.investeeName);
      expect(names((await owner.get('/transactions?search=horiz').expect(200)).body)).toEqual(['Horizon Trading']);
      expect(names((await owner.get('/transactions?search=soybeans').expect(200)).body)).toEqual(['Horizon Trading']);
      expect((await owner.get('/transactions?search=zzz').expect(200)).body.total).toBe(0);
      // Typed text is matched as plain text, never as a pattern.
      expect((await owner.get('/transactions?search=.*').expect(200)).body.total).toBe(0);
      expect(names((await owner.get('/transactions?sortBy=investee&sortDirection=asc').expect(200)).body)).toEqual(['Alpha Commodities', 'Horizon Trading']);
      expect(names((await owner.get('/transactions?sortBy=investee&sortDirection=desc').expect(200)).body)).toEqual(['Horizon Trading', 'Alpha Commodities']);
      for (const query of ['sortBy=procurementPriceAmount', 'sortBy=__proto__', 'sortDirection=sideways', `search=${'x'.repeat(81)}`]) {
        expect((await owner.get(`/transactions?${query}`)).status, query).toBe(400);
      }
    });
  });

  describe('positions and exposure (R15, R16)', () => {
    const position = (investor: OrganizationDocument, capitalInput: string) => ({
      _investorOrganizationId: investor._id.toHexString(),
      capitalInput,
    });

    it('R16: a transaction shows its positions and the totals calculated from them', async () => {
      const officer = await signedIn(EMAILS.officer);
      const created = await createTransaction(officer);
      const added = await officer
        .post(`/transactions/${created._id}/positions`)
        .send({ ...position(investorA, '100000000'), repaid: { amount: 5 } })
        .expect(201);
      expect(added.body).toMatchObject({
        investorName: 'Investor A',
        capital: { amount: 10_000_000_000, currency: 'NGN' },
        repaid: { amount: 0 },
        outstanding: { amount: 10_000_000_000 },
      });
      await officer.post(`/transactions/${created._id}/positions`).send(position(investorB, '25000000.50')).expect(201);
      const detail = await officer.get(`/transactions/${created._id}`).expect(200);
      expect(detail.body.positionCount).toBe(2);
      expect(detail.body.totals).toEqual({
        deployed: { amount: 10_000_000_000 + 2_500_000_050, currency: 'NGN' },
        repaid: { amount: 0, currency: 'NGN' },
        outstanding: { amount: 10_000_000_000 + 2_500_000_050, currency: 'NGN' },
      });
    });

    it('R16: an investor\'s exposure is the sum across its positions in different transactions', async () => {
      const owner = await signedIn(EMAILS.owner);
      const alphaTransaction = await createTransaction(owner);
      const horizonTransaction = await createTransaction(owner, {
        _investeeOrganizationId: horizon._id.toHexString(),
        commodity: 'SOYBEANS',
      });
      await owner.post(`/transactions/${alphaTransaction._id}/positions`).send(position(investorA, '100000000')).expect(201);
      await owner.post(`/transactions/${horizonTransaction._id}/positions`).send(position(investorA, '50000000')).expect(201);
      await owner.post(`/transactions/${horizonTransaction._id}/positions`).send(position(investorB, '60000000')).expect(201);

      const a = await owner.get(`/transactions/exposure/investors/${investorA._id.toHexString()}`).expect(200);
      expect(a.body).toMatchObject({ investorName: 'Investor A', positionCount: 2 });
      expect(a.body.totals.deployed.amount).toBe(15_000_000_000);
      expect(a.body.totals.outstanding.amount).toBe(15_000_000_000);
      const b = await owner.get(`/transactions/exposure/investors/${investorB._id.toHexString()}`).expect(200);
      expect(b.body.totals.deployed.amount).toBe(6_000_000_000);
      // Only an investor organization has an exposure.
      await owner.get(`/transactions/exposure/investors/${alpha._id.toHexString()}`).expect(404);
    });

    it('R15: one live position per investor, and only an active investor organization can hold one', async () => {
      const owner = await signedIn(EMAILS.owner);
      const created = await createTransaction(owner);
      await owner.post(`/transactions/${created._id}/positions`).send(position(investorA, '1000')).expect(201);
      const duplicate = await owner.post(`/transactions/${created._id}/positions`).send(position(investorA, '2000')).expect(409);
      expect(duplicate.body.code).toBe('INVALID_STATE');
      for (const wrong of [alpha, vouchline]) {
        const response = await owner.post(`/transactions/${created._id}/positions`).send(position(wrong, '1000')).expect(404);
        expect(response.body).toEqual(NOT_FOUND);
      }
      await owner.post(`/transactions/${created._id}/positions`).send(position(investorB, '0')).expect(400);
      await owner.post(`/transactions/${created._id}/positions`).send(position(investorB, '10.001')).expect(400);
      expect(await positions.countDocuments()).toBe(1);
    });

    it('keeps an amount above 2^31 exact through the API and storage', async () => {
      const owner = await signedIn(EMAILS.owner);
      const created = await createTransaction(owner);
      const added = await owner.post(`/transactions/${created._id}/positions`).send(position(investorA, '21474836.48')).expect(201);
      expect(added.body.capital.amount).toBe(2_147_483_648);
      const detail = await owner.get(`/transactions/${created._id}`).expect(200);
      expect(detail.body.totals.deployed.amount).toBe(2_147_483_648);
    });

    it('changes capital and archives a position, and an archived investor can be added again', async () => {
      const owner = await signedIn(EMAILS.owner);
      const created = await createTransaction(owner);
      const added = await owner.post(`/transactions/${created._id}/positions`).send(position(investorA, '1000')).expect(201);
      const changed = await owner
        .patch(`/transactions/${created._id}/positions/${added.body._id}`)
        .send({ version: added.body.version, capitalInput: '2500.25' })
        .expect(200);
      expect(changed.body.capital.amount).toBe(250_025);
      expect(changed.body.version).toBe(added.body.version + 1);
      await owner
        .post(`/transactions/${created._id}/positions/${added.body._id}/archive`)
        .send({ version: changed.body.version })
        .expect(204);
      const detail = await owner.get(`/transactions/${created._id}`).expect(200);
      expect(detail.body.positions).toHaveLength(0);
      expect(detail.body.totals.deployed.amount).toBe(0);
      expect(await positions.countDocuments()).toBe(1); // archived, never deleted
      await owner.post(`/transactions/${created._id}/positions`).send(position(investorA, '3000')).expect(201);
    });

    it('a position of another transaction is not found through this one (R6)', async () => {
      const owner = await signedIn(EMAILS.owner);
      const one = await createTransaction(owner);
      const two = await createTransaction(owner);
      const added = await owner.post(`/transactions/${one._id}/positions`).send(position(investorA, '1000')).expect(201);
      const response = await owner
        .patch(`/transactions/${two._id}/positions/${added.body._id}`)
        .send({ version: 0, capitalInput: '5' })
        .expect(404);
      expect(response.body).toEqual(NOT_FOUND);
    });
  });

  describe('editing, archiving and two people at once (CLAUDE.md sec. 5.2)', () => {
    it('applies one of two simultaneous edits and refuses the other as stale, never losing either silently', async () => {
      const owner = await signedIn(EMAILS.owner);
      const officer = await signedIn(EMAILS.officer);
      const created = await createTransaction(owner);
      const results = await Promise.all([
        owner.patch(`/transactions/${created._id}`).send({ version: created.version, activity: 'From the owner' }),
        officer.patch(`/transactions/${created._id}`).send({ version: created.version, activity: 'From the officer' }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
      const stale = results.find((result) => result.status === 409)!;
      expect(stale.body.code).toBe('STALE_RECORD');
      const stored = await transactions.findById(created._id).lean();
      expect(['From the owner', 'From the officer']).toContain(stored!.activity);
    });

    it('refuses an edit made against an old version, and an edit that changes nothing', async () => {
      const owner = await signedIn(EMAILS.owner);
      const created = await createTransaction(owner);
      await owner.patch(`/transactions/${created._id}`).send({ version: created.version, activity: 'One' }).expect(200);
      const old = await owner.patch(`/transactions/${created._id}`).send({ version: created.version, activity: 'Two' }).expect(409);
      expect(old.body.code).toBe('STALE_RECORD');
      const nothing = await owner.patch(`/transactions/${created._id}`).send({ version: created.version + 1 }).expect(400);
      expect(nothing.body.code).toBe('INVALID_INPUT');
    });

    it('changes the volume together with its unit, and refuses a volume without one', async () => {
      const owner = await signedIn(EMAILS.owner);
      const created = await createTransaction(owner);
      await owner.patch(`/transactions/${created._id}`).send({ version: created.version, expectedVolumeInput: '90' }).expect(400);
      const changed = await owner
        .patch(`/transactions/${created._id}`)
        .send({ version: created.version, expectedVolumeInput: '90', expectedVolumeUnit: 'TONNE', shortfallThresholdBasisPoints: 500 })
        .expect(200);
      expect(changed.body.expectedVolume.quantity).toBe(90_000);
      expect(changed.body.shortfallThresholdBasisPoints).toBe(500);
    });

    it('R36: a closed transaction is read-only', async () => {
      const owner = await signedIn(EMAILS.owner);
      const created = await createTransaction(owner);
      await transactions.updateOne({ _id: created._id }, { status: TransactionStatus.Closed });
      await owner.patch(`/transactions/${created._id}`).send({ version: created.version, activity: 'Late' }).expect(409);
      await owner
        .post(`/transactions/${created._id}/positions`)
        .send({ _investorOrganizationId: investorA._id.toHexString(), capitalInput: '1' })
        .expect(409);
    });

    it('archives a transaction with its positions, hides it, and deletes nothing (README sec. 7)', async () => {
      const owner = await signedIn(EMAILS.owner);
      const created = await createTransaction(owner);
      await owner
        .post(`/transactions/${created._id}/positions`)
        .send({ _investorOrganizationId: investorA._id.toHexString(), capitalInput: '1000' })
        .expect(201);
      await owner.post(`/transactions/${created._id}/archive`).send({ version: created.version }).expect(204);

      expect((await owner.get('/transactions').expect(200)).body.total).toBe(0);
      expect((await owner.get('/transactions?archived=true').expect(200)).body.total).toBe(1);
      expect(await transactions.countDocuments()).toBe(1);
      expect(await positions.countDocuments({ archivedDateTime: { $ne: null } })).toBe(1);
      const exposure = await owner.get(`/transactions/exposure/investors/${investorA._id.toHexString()}`).expect(200);
      expect(exposure.body.totals.deployed.amount).toBe(0);
      await owner.post(`/transactions/${created._id}/archive`).send({ version: created.version + 1 }).expect(409);
      await owner.patch(`/transactions/${created._id}`).send({ version: created.version + 1, activity: 'x' }).expect(409);
    });
  });

  describe('the activity history (R42)', () => {
    it('records who created, changed and archived, filterable by transaction', async () => {
      const officer = await signedIn(EMAILS.officer);
      const created = await createTransaction(officer);
      const other = await createTransaction(officer);
      const added = await officer
        .post(`/transactions/${created._id}/positions`)
        .send({ _investorOrganizationId: investorA._id.toHexString(), capitalInput: '1000' })
        .expect(201);
      await officer
        .patch(`/transactions/${created._id}/positions/${added.body._id}`)
        .send({ version: added.body.version, capitalInput: '2000' })
        .expect(200);
      await officer.patch(`/transactions/${created._id}`).send({ version: created.version, activity: 'Changed' }).expect(200);
      await officer
        .post(`/transactions/${created._id}/positions/${added.body._id}/archive`)
        .send({ version: added.body.version + 1 })
        .expect(204);
      await officer.post(`/transactions/${other._id}/archive`).send({ version: other.version }).expect(204);

      const owner = await signedIn(EMAILS.owner);
      const history = await owner.get(`/activity?_transactionId=${created._id}`).expect(200);
      expect(history.body.items.map((item: { action: string }) => item.action).sort()).toEqual(
        [
          ActivityAction.TransactionCreated,
          ActivityAction.PositionAdded,
          ActivityAction.PositionUpdated,
          ActivityAction.TransactionUpdated,
          ActivityAction.PositionArchived,
        ].sort(),
      );
      expect(history.body.items.every((item: { actor: { firstName: string } }) => item.actor.firstName === 'Tunde')).toBe(true);
      const others = await owner.get(`/activity?_transactionId=${other._id}`).expect(200);
      expect(others.body.items.map((item: { action: string }) => item.action).sort()).toEqual(
        [ActivityAction.TransactionArchived, ActivityAction.TransactionCreated].sort(),
      );
    });

    it('writes nothing to the history when a change fails', async () => {
      const owner = await signedIn(EMAILS.owner);
      await owner.post('/transactions').send(alphaBody({ procurementPriceInput: '0' })).expect(400);
      expect(await activity.countDocuments({ action: ActivityAction.TransactionCreated })).toBe(0);
    });
  });

  describe('the pickers on transaction forms', () => {
    it('lets any staff member list the active investors or investees by name, and nobody else', async () => {
      await organizations.create({ name: 'Dormant Investee', domain: OrganizationDomain.Investee, status: OrganizationStatus.Archived });
      for (const email of [EMAILS.officer, EMAILS.reviewer, EMAILS.owner]) {
        const browser = await signedIn(email);
        const investees = (await browser.get('/transactions/lookups/organizations?domain=INVESTEE').expect(200)).body as { _id: string; name: string }[];
        expect(investees.map((item) => item.name)).toEqual(['Alpha Commodities', 'Horizon Trading']);
        const investors = (await browser.get('/transactions/lookups/organizations?domain=INVESTOR').expect(200)).body as { name: string }[];
        expect(investors.map((item) => item.name)).toEqual(['Investor A', 'Investor B']);
        const found = (await browser.get('/transactions/lookups/organizations?domain=INVESTEE&search=alp').expect(200)).body as { name: string }[];
        expect(found.map((item) => item.name)).toEqual(['Alpha Commodities']);
        expect((await browser.get('/transactions/lookups/organizations?domain=INVESTEE&search=.*').expect(200)).body).toEqual([]);
        await browser.get('/transactions/lookups/organizations?domain=INTERNAL').expect(400);
        await browser.get('/transactions/lookups/organizations').expect(400);
      }
      expect((await (await signedIn(EMAILS.investorA)).get('/transactions/lookups/organizations?domain=INVESTEE')).status).toBe(403);
      expect((await (await signedIn(EMAILS.alpha)).get('/transactions/lookups/organizations?domain=INVESTOR')).status).toBe(403);
      expect((await t.webAgent().get('/transactions/lookups/organizations?domain=INVESTOR')).status).toBe(401);
    });
  });
});
