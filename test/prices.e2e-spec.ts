import { getModelToken } from '@nestjs/mongoose';
import { type Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { PriceRefreshService } from '../src/domains/prices/price-refresh.service.js';
import { expectedMonthlyPeriod } from '../src/domains/prices/price-policy.js';
import { AlertsService } from '../src/domains/transactions/alerts/alerts.service.js';
import { ActivityAction } from '../src/entities/domains/activity/activity-action.enum.js';
import { ActivityRecord, type ActivityRecordDocument } from '../src/entities/domains/activity/activity-record.schema.js';
import { Agreement } from '../src/entities/domains/agreements/agreement.schema.js';
import { Alert } from '../src/entities/domains/alerts/alert.schema.js';
import { Recommendation } from '../src/entities/domains/alerts/recommendation.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { Organization, type OrganizationDocument } from '../src/entities/domains/organizations/organization.schema.js';
import { CommodityPrice } from '../src/entities/domains/prices/commodity-price.schema.js';
import { CommodityReferencePrice } from '../src/entities/domains/prices/commodity-reference-price.schema.js';
import { StubCrossCheckSource } from './helpers/stub-price-sources.js';
import { PriceObservation } from '../src/entities/domains/prices/price-observation.schema.js';
import { ExchangeRate } from '../src/entities/domains/prices/exchange-rate.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { SEEDED_ROLES } from '../src/entities/domains/roles/seeded-roles.js';
import { Milestone } from '../src/entities/domains/schedules/milestone.schema.js';
import { MonitoringDate } from '../src/entities/domains/schedules/monitoring-date.schema.js';
import { Instalment } from '../src/entities/domains/schedules/instalment.schema.js';
import { RepaymentEntry } from '../src/entities/domains/repayments/repayment-entry.schema.js';
import { MonitoringReport } from '../src/entities/domains/reports/monitoring-report.schema.js';
import { EvidenceFile } from '../src/entities/domains/reports/evidence-file.schema.js';
import { Position } from '../src/entities/domains/transactions/position.schema.js';
import { Transaction } from '../src/entities/domains/transactions/transaction.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { Commodity } from '../src/entities/domains/commodities/commodity.enum.js';
import { Currency } from '../src/money/currency.js';
import { businessCalendarDate } from '../src/time/business-day.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';

const PASSWORD = 'the-first-password-123';
const START = '2020-01-01T00:00:00.000Z';

describe('market prices and staleness (README R28 to R31, R40)', () => {
  let t: TestApp;
  let passwordHash: string;
  let organizations: Model<OrganizationDocument>;
  let users: Model<UserDocument>;
  let roles: Model<RoleDocument>;
  let activity: Model<ActivityRecordDocument>;
  let others: Model<unknown>[];
  let priceModel: Model<unknown>;
  let rateModel: Model<unknown>;
  let observationModel: Model<unknown>;
  let referenceModel: Model<unknown>;
  let alertModel: Model<unknown>;
  let vouchline: OrganizationDocument;
  let investor: OrganizationDocument;
  let alpha: OrganizationDocument;
  let refresh: PriceRefreshService;
  let alerts: AlertsService;

  const EMAIL = { owner: 'owner@vouchline.test', officer: 'officer@vouchline.test', investor: 'a@investor.test', alpha: 'alpha@investee.test' } as const;

  const signedIn = async (email: string) => {
    const browser = t.webAgent();
    await browser.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return browser;
  };
  type Browser = Awaited<ReturnType<typeof signedIn>>;

  const today = () => businessCalendarDate(t.clock.now());
  const rate = (rateText: string) => ({ from: Currency.Usd, to: Currency.Ngn, rateText, sourceName: 'Test rates', sourceUpdatedDateTime: t.clock.now() });
  const soybean = (amount: number, observedDate = expectedMonthlyPeriod(today())) => ({
    commodity: Commodity.Soybeans,
    amount,
    currency: Currency.Usd,
    observedDate,
    basis: 'Monthly average, USD per metric tonne',
    sourceName: 'World Bank Pink Sheet',
  });
  const priceOf = async (browser: Browser, commodity: string) => {
    const body = (await browser.get('/prices').expect(200)).body as { prices: Array<Record<string, unknown>>; rate: Record<string, unknown> | null };
    return { price: body.prices.find((price) => price.commodity === commodity)!, rate: body.rate };
  };

  /** A transaction in `commodity` with a procurement price of N1,000,000 and a projected selling price of N1,250,000 a tonne. */
  async function transactionIn(commodity: string) {
    const officer = await signedIn(EMAIL.officer);
    const created = await officer
      .post('/transactions')
      .send({
        _investeeOrganizationId: alpha._id.toHexString(),
        activity: 'Trade',
        commodity,
        startDate: START,
        expectedVolumeInput: '100',
        expectedVolumeUnit: 'TONNE',
        procurementPriceInput: '1000000',
        projectedSellingPriceInput: '1250000',
      })
      .expect(201);
    const transactionId = created.body._id as string;
    await officer.post(`/transactions/${transactionId}/positions`).send({ _investorOrganizationId: investor._id.toHexString(), capitalInput: '100000000' }).expect(201);
    const owner = await signedIn(EMAIL.owner);
    await owner.post(`/transactions/${transactionId}/agreements`).send({ _investorOrganizationId: investor._id.toHexString(), reference: 'AGR-A', startDate: START }).expect(201);
    return { officer, owner, transactionId };
  }
  const openKinds = async (browser: Browser, transactionId: string) =>
    ((await browser.get(`/transactions/${transactionId}/alerts`).expect(200)).body as Array<{ riskType: string; status: string; message: string; readyToResolve: boolean }>).filter((alert) => alert.status === 'OPEN');

  beforeAll(async () => {
    t = await createTestApp();
    const get = <T>(token: unknown) => t.moduleRef.get<T>(token as never, { strict: false });
    organizations = get(getModelToken(Organization.name));
    users = get(getModelToken(User.name));
    roles = get(getModelToken(Role.name));
    activity = get(getModelToken(ActivityRecord.name));
    priceModel = get(getModelToken(CommodityPrice.name));
    rateModel = get(getModelToken(ExchangeRate.name));
    observationModel = get(getModelToken(PriceObservation.name));
    referenceModel = get(getModelToken(CommodityReferencePrice.name));
    alertModel = get(getModelToken(Alert.name));
    others = [Transaction, Position, Agreement, Milestone, MonitoringDate, Instalment, RepaymentEntry, MonitoringReport, EvidenceFile, Alert, Recommendation].map((model) => get<Model<unknown>>(getModelToken(model.name)));
    refresh = get(PriceRefreshService);
    alerts = get(AlertsService);
    passwordHash = await get<PasswordHasher>(PasswordHasher).hash(PASSWORD);
    await Promise.all([organizations, users, roles, activity, priceModel, rateModel, observationModel, referenceModel, ...others].map((model) => (model as Model<unknown>).init()));
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    t.priceSource.next = null;
    t.priceSource.history = [];
    t.rateSource.next = null;
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all([organizations, users, roles, priceModel, rateModel, observationModel, referenceModel, ...others].map((model) => (model as Model<unknown>).deleteMany({})));
    await roles.create(SEEDED_ROLES.map((role) => ({ ...role })));
    const officerRole = (await roles.findOne({ code: RoleCode.MonitoringOfficer }))!;
    vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    investor = await organizations.create({ name: 'Investor A', domain: OrganizationDomain.Investor });
    alpha = await organizations.create({ name: 'Alpha Commodities', domain: OrganizationDomain.Investee });
    const person = { lastName: 'Person', phoneNumber: '0000000000', passwordHash, status: UserStatus.Active };
    await users.create([
      { ...person, firstName: 'Olu', email: EMAIL.owner, _organizationId: vouchline._id, isOwner: true },
      { ...person, firstName: 'Tunde', email: EMAIL.officer, _organizationId: vouchline._id, _roleId: officerRole._id },
      { ...person, firstName: 'Amaka', email: EMAIL.investor, _organizationId: investor._id, isOwner: true },
      { ...person, firstName: 'Musa', email: EMAIL.alpha, _organizationId: alpha._id, isOwner: true },
    ]);
  });

  describe('R30: unavailable, never zero', () => {
    it('shows every commodity as unavailable, with no price at all, until one exists', async () => {
      const owner = await signedIn(EMAIL.owner);
      const { price, rate: current } = await priceOf(owner, 'SOYBEANS');
      expect(price).toMatchObject({ status: 'UNAVAILABLE', price: null, label: null, estimate: null, settable: false });
      expect(current).toBeNull();
      expect((await priceOf(owner, 'SESAME')).price).toMatchObject({ status: 'UNAVAILABLE', price: null, settable: true });
    });

    it('a refresh with every source down stores nothing and leaves prices unavailable', async () => {
      expect(await refresh.refreshAll()).toEqual({ refreshed: [], failed: ['stub-prices', 'stub-rate'] });
      expect(await priceModel.countDocuments()).toBe(0);
      expect(await rateModel.countDocuments()).toBe(0);
    });
  });

  describe('R28, R29, README sec. 5: a live price, labelled, converted with its rate as an estimate', () => {
    it('stores the benchmark as LIVE SOURCE in USD and gives the naira estimate with the rate, its source and date', async () => {
      t.priceSource.next = [soybean(52_346)];
      t.rateSource.next = rate('1520.31');
      expect(await refresh.refreshAll()).toEqual({ refreshed: ['stub-prices', 'stub-rate'], failed: [] });
      const { price, rate: current } = await priceOf(await signedIn(EMAIL.officer), 'SOYBEANS');
      expect(price).toMatchObject({
        status: 'CURRENT',
        kind: 'LIVE_SOURCE',
        label: 'LIVE SOURCE',
        price: { amount: 52_346, currency: 'USD' },
        sourceName: 'World Bank Pink Sheet',
        // USD 523.46 at 1520.31 is N795,821.47.
        estimate: { price: { amount: 79_582_147, currency: 'NGN' }, rate: { rateText: '1520.31', sourceName: 'Test rates', status: 'CURRENT' } },
      });
      expect(current).toMatchObject({ rateText: '1520.31', from: 'USD', to: 'NGN' });
    });

    it('refreshing twice, or two at the same moment, leaves one price and one rate', async () => {
      t.priceSource.next = [soybean(52_346)];
      t.rateSource.next = rate('1520.31');
      await Promise.all([refresh.refreshAll(), refresh.refreshAll(), refresh.refreshAll()]);
      await refresh.refreshAll();
      expect(await priceModel.countDocuments()).toBe(1);
      expect(await rateModel.countDocuments()).toBe(1);
    });
  });

  describe('README sec. 5: a second source is shown beside the price in use, for comparison only', () => {
    const imf = (amount: number, observedDate = expectedMonthlyPeriod(today())) => ({ ...soybean(amount, observedDate), sourceName: 'IMF Primary Commodity Price System', basis: 'Monthly price, US dollars per metric tonne' });
    /** Adds the stand-in second source to the refresh for the length of one test. */
    async function withCrossCheck<T>(run: (source: StubCrossCheckSource) => Promise<T>): Promise<T> {
      const source = new StubCrossCheckSource();
      const sources = (refresh as unknown as { sources: unknown[] }).sources;
      sources.push(source);
      try {
        return await run(source);
      } finally {
        sources.pop();
      }
    }

    it('stores the second price beside the one in use, with the difference, and leaves the price, history and alerts alone', async () => {
      await withCrossCheck(async (cross) => {
        t.priceSource.next = [soybean(50_000)];
        cross.next = [imf(44_500)];
        t.rateSource.next = rate('1520.31');
        expect(await refresh.refreshAll()).toEqual({ refreshed: ['stub-prices', 'stub-cross-check', 'stub-rate'], failed: [] });
        const { price } = await priceOf(await signedIn(EMAIL.officer), 'SOYBEANS');
        expect(price).toMatchObject({ price: { amount: 50_000 }, sourceName: 'World Bank Pink Sheet' });
        expect(price.crossCheck).toMatchObject({
          sourceName: 'IMF Primary Commodity Price System',
          price: { amount: 44_500, currency: 'USD' },
          status: 'CURRENT',
          // US$445.00 against US$500.00 in use: 55 dollars lower, which is 1,100 basis points (11%) of the price in use.
          difference: { amount: { amount: 5_500, currency: 'USD' }, direction: 'DOWN', basisPoints: 1_100 },
        });
        expect(await priceModel.countDocuments()).toBe(1);
        expect(await observationModel.countDocuments()).toBe(1);
        expect(await referenceModel.countDocuments()).toBe(1);
      });
    });

    it('refreshing twice, or at the same moment, leaves one second price', async () => {
      await withCrossCheck(async (cross) => {
        t.priceSource.next = [soybean(50_000)];
        cross.next = [imf(44_500)];
        t.rateSource.next = rate('1520.31');
        await Promise.all([refresh.refreshAll(), refresh.refreshAll(), refresh.refreshAll()]);
        expect(await referenceModel.countDocuments()).toBe(1);
      });
    });

    it('a failed second source keeps its last price, marked outdated, and never disturbs the price in use', async () => {
      await withCrossCheck(async (cross) => {
        t.priceSource.next = [soybean(50_000)];
        cross.next = [imf(44_500)];
        t.rateSource.next = rate('1520.31');
        await refresh.refreshAll();
        t.clock.advanceSeconds(1);
        cross.next = null;
        expect(await refresh.refreshAll()).toEqual({ refreshed: ['stub-prices', 'stub-rate'], failed: ['stub-cross-check'] });
        const { price } = await priceOf(await signedIn(EMAIL.officer), 'SOYBEANS');
        expect(price).toMatchObject({ status: 'CURRENT', price: { amount: 50_000 } });
        expect(price.crossCheck).toMatchObject({ price: { amount: 44_500 }, status: 'OUTDATED' });
      });
    });

    it('shows no comparison until the second source has answered', async () => {
      t.priceSource.next = [soybean(50_000)];
      t.rateSource.next = rate('1520.31');
      await refresh.refreshAll();
      const body = (await (await signedIn(EMAIL.officer)).get('/prices').expect(200)).body as { prices: Array<{ crossCheck: unknown }> };
      expect(body.prices.every((price) => price.crossCheck === null)).toBe(true);
    });
  });

  describe('R30: a failed source keeps the last good price, marked outdated', () => {
    it('keeps the price and rate, and marks both outdated, never zero', async () => {
      t.priceSource.next = [soybean(52_346)];
      t.rateSource.next = rate('1520.31');
      await refresh.refreshAll();
      t.clock.advanceSeconds(1);
      t.priceSource.next = null;
      t.rateSource.next = null;
      expect((await refresh.refreshAll()).failed).toEqual(['stub-prices', 'stub-rate']);
      const { price, rate: current } = await priceOf(await signedIn(EMAIL.owner), 'SOYBEANS');
      expect(price).toMatchObject({ status: 'OUTDATED', label: 'LIVE SOURCE', price: { amount: 52_346 } });
      expect(current).toMatchObject({ status: 'OUTDATED', rateText: '1520.31' });
    });

    it('a later good refresh makes it current again', async () => {
      t.priceSource.next = [soybean(52_346)];
      t.rateSource.next = rate('1520.31');
      await refresh.refreshAll();
      t.clock.advanceSeconds(1);
      t.priceSource.next = null;
      await refresh.refreshAll();
      t.clock.advanceSeconds(1);
      t.priceSource.next = [soybean(53_000)];
      await refresh.refreshAll();
      const { price } = await priceOf(await signedIn(EMAIL.owner), 'SOYBEANS');
      expect(price).toMatchObject({ status: 'CURRENT', price: { amount: 53_000 } });
    });

    it('a monthly price is outdated once a newer month should have been published', async () => {
      const older = expectedMonthlyPeriod(today());
      older.setUTCMonth(older.getUTCMonth() - 1);
      t.priceSource.next = [soybean(52_346, older)];
      t.rateSource.next = rate('1520.31');
      await refresh.refreshAll();
      expect((await priceOf(await signedIn(EMAIL.owner), 'SOYBEANS')).price.status).toBe('OUTDATED');
    });
  });

  describe('R29: manual and simulated prices are set by the owner only', () => {
    it('the owner sets a MANUAL then a SIMULATED price, each labelled, and it stays current', async () => {
      const owner = await signedIn(EMAIL.owner);
      const manual = await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1200000' }).expect(200);
      expect(manual.body).toMatchObject({ commodity: 'SESAME', status: 'CURRENT', kind: 'MANUAL', label: 'MANUAL', price: { amount: 120_000_000, currency: 'NGN' }, estimate: null });
      const simulated = await owner.put('/prices/LITHIUM_ORE').send({ kind: 'SIMULATED', priceInput: '370000' }).expect(200);
      expect(simulated.body).toMatchObject({ label: 'SIMULATED', price: { amount: 37_000_000 } });
      expect(await priceModel.countDocuments()).toBe(2);
      expect(await activity.countDocuments({ action: ActivityAction.PriceSet })).toBe(2);
    });

    it('staff who are not the owner, investors and investees cannot set a price', async () => {
      for (const email of [EMAIL.officer, EMAIL.investor, EMAIL.alpha]) {
        const browser = await signedIn(email);
        await browser.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1' }).expect(403);
      }
      expect(await priceModel.countDocuments()).toBe(0);
    });

    it('only Vouchline staff may read the prices page; an investor or investee may not', async () => {
      await (await signedIn(EMAIL.officer)).get('/prices').expect(200);
      await (await signedIn(EMAIL.investor)).get('/prices').expect(403);
      await (await signedIn(EMAIL.alpha)).get('/prices').expect(403);
      await t.webAgent().get('/prices').expect(401);
    });

    it('refuses a price for a live-source commodity, an unknown commodity, a live kind, zero and bad numbers', async () => {
      const owner = await signedIn(EMAIL.owner);
      await owner.put('/prices/SOYBEANS').send({ kind: 'MANUAL', priceInput: '100' }).expect(409);
      await owner.put('/prices/COPPER').send({ kind: 'MANUAL', priceInput: '100' }).expect(404);
      await owner.put('/prices/SESAME').send({ kind: 'LIVE_SOURCE', priceInput: '100' }).expect(400);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '0' }).expect(400);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1,000' }).expect(400);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '10.123' }).expect(400);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '-5' }).expect(400);
      expect(await priceModel.countDocuments()).toBe(0);
    });
  });

  describe('the price history chart (README sec. 5)', () => {
    const monthsBack = (count: number) => {
      const month = expectedMonthlyPeriod(today());
      month.setUTCMonth(month.getUTCMonth() - count);
      return month;
    };
    type Point = { observedDate: string; price: { amount: number }; label: string };
    const historyOf = async (commodity: string) => ((await priceOf(await signedIn(EMAIL.officer), commodity)).price.history as Point[]);

    it('keeps one point per month, oldest first, however often the refresh repeats or runs at once', async () => {
      t.priceSource.history = [soybean(50_000, monthsBack(2)), soybean(51_000, monthsBack(1)), soybean(52_000)];
      t.priceSource.next = [soybean(52_000)];
      t.rateSource.next = rate('1520.31');
      await Promise.all([refresh.refreshAll(), refresh.refreshAll(), refresh.refreshAll()]);
      await refresh.refreshAll();
      const points = await historyOf('SOYBEANS');
      expect(points.map((point) => point.price.amount)).toEqual([50_000, 51_000, 52_000]);
      expect(points.every((point) => point.label === 'LIVE SOURCE')).toBe(true);
      expect(await observationModel.countDocuments()).toBe(3);
    });

    it('a corrected figure for a month replaces that month and adds no point', async () => {
      t.priceSource.history = [soybean(50_000, monthsBack(1)), soybean(52_000)];
      t.priceSource.next = [soybean(52_000)];
      await refresh.refreshAll();
      t.priceSource.history = [soybean(50_500, monthsBack(1)), soybean(52_000)];
      await refresh.refreshAll();
      expect((await historyOf('SOYBEANS')).map((point) => point.price.amount)).toEqual([50_500, 52_000]);
    });

    it('a failed refresh adds nothing, and a commodity with no history has an empty list, never a zero', async () => {
      t.priceSource.history = [soybean(52_000)];
      expect((await refresh.refreshAll()).failed).toContain('stub-prices');
      expect(await observationModel.countDocuments()).toBe(0);
      expect(await historyOf('SOYBEANS')).toEqual([]);
      expect(await historyOf('SESAME')).toEqual([]);
    });

    it('a price set by hand adds a labelled point for the day, and setting it again that day replaces it', async () => {
      const owner = await signedIn(EMAIL.owner);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1200000' }).expect(200);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1300000' }).expect(200);
      const points = await historyOf('SESAME');
      expect(points).toHaveLength(1);
      expect(points[0]).toMatchObject({ price: { amount: 130_000_000 }, label: 'MANUAL' });
      await owner.put('/prices/SESAME').send({ kind: 'SIMULATED', priceInput: '1100000' }).expect(200);
      expect((await historyOf('SESAME')).map((point) => point.label).sort()).toEqual(['MANUAL', 'SIMULATED']);
    });

    it('two prices set at the same moment both succeed and leave one point for the day, never a clash', async () => {
      const owner = await signedIn(EMAIL.owner);
      const other = await signedIn(EMAIL.owner);
      const responses = await Promise.all([
        owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1200000' }),
        other.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1300000' }),
        owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1400000' }),
      ]);
      expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
      expect(await historyOf('SESAME')).toHaveLength(1);
    });

    it('the history reaches the transaction page for staff, investor and investee', async () => {
      const { owner, transactionId } = await transactionIn('SESAME');
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1200000' }).expect(200);
      for (const [email, base] of [[EMAIL.officer, '/transactions'], [EMAIL.investor, '/portfolio/transactions'], [EMAIL.alpha, '/my/transactions']] as const) {
        const body = (await (await signedIn(email)).get(`${base}/${transactionId}`).expect(200)).body as { market: { price: { history: Point[] } } };
        expect(body.market.price.history).toHaveLength(1);
      }
    });
  });

  describe('R28, R31: the transaction shows its commodity price and what it means', () => {
    it('staff, the investor and the investee each see the labelled price; unavailable shows no figure', async () => {
      const { owner, transactionId } = await transactionIn('SESAME');
      const detail = async (browser: Browser, base: string) => (await browser.get(`${base}/${transactionId}`).expect(200)).body as { market: Record<string, unknown> };
      const before = await detail(owner, '/transactions');
      expect(before.market).toMatchObject({ marketPerTonne: null, marketVsProjectedBasisPoints: null, estimatedMargin: null, priceExposure: null, projectedVsProcurementBasisPoints: 12_500 });
      expect(before.market.price).toMatchObject({ status: 'UNAVAILABLE', price: null });

      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1200000' }).expect(200);
      const staff = await detail(owner, '/transactions');
      expect(staff.market).toMatchObject({ marketPerTonne: { amount: 120_000_000, currency: 'NGN' }, marketVsProjectedBasisPoints: 9600 });
      expect(staff.market.price).toMatchObject({ label: 'MANUAL' });
      const asInvestor = await detail(await signedIn(EMAIL.investor), '/portfolio/transactions');
      expect(asInvestor.market.price).toMatchObject({ label: 'MANUAL', status: 'CURRENT' });
      const asInvestee = await detail(await signedIn(EMAIL.alpha), '/my/transactions');
      expect(asInvestee.market.price).toMatchObject({ label: 'MANUAL', status: 'CURRENT' });
    });
  });

  describe('R40: the adverse price alert', () => {
    it('is raised when the converted market price is more than 10% below the projected selling price, stating label and date', async () => {
      const { owner, transactionId } = await transactionIn('SESAME');
      // Projected N1,250,000 a tonne; a market price of N1,000,000 is 20% below.
      await owner.put('/prices/SESAME').send({ kind: 'SIMULATED', priceInput: '1000000' }).expect(200);
      await alerts.evaluateById(transactionId);
      const open = await openKinds(owner, transactionId);
      expect(open).toHaveLength(1);
      expect(open[0]).toMatchObject({ riskType: 'PRICE_ADVERSE' });
      expect(open[0]!.message).toMatch(/^The market price \(SIMULATED, \d{1,2} [A-Z][a-z]{2} \d{4}\) is 20% below the projected selling price\.$/);
    });

    it('is not raised at 10% below or less, and is ready to resolve once the price recovers (R34)', async () => {
      const { owner, transactionId } = await transactionIn('SESAME');
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1125000' }).expect(200);
      await alerts.evaluateById(transactionId);
      expect(await openKinds(owner, transactionId)).toHaveLength(0);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1000000' }).expect(200);
      await alerts.evaluateById(transactionId);
      expect(await openKinds(owner, transactionId)).toHaveLength(1);
      await owner.put('/prices/SESAME').send({ kind: 'MANUAL', priceInput: '1250000' }).expect(200);
      await alerts.evaluateById(transactionId);
      expect((await openKinds(owner, transactionId))[0]).toMatchObject({ riskType: 'PRICE_ADVERSE', readyToResolve: true });
    });

    it('is never raised from an unavailable price, and not from an outdated one either', async () => {
      const { owner, transactionId } = await transactionIn('SOYBEANS');
      await alerts.evaluateById(transactionId);
      expect(await openKinds(owner, transactionId)).toHaveLength(0);

      // A very low soybean price, converted: USD 100.00 at 1000 is N100,000 a tonne, far below N1,250,000.
      t.priceSource.next = [soybean(10_000)];
      t.rateSource.next = rate('1000');
      await refresh.refreshAll();
      await alerts.evaluateById(transactionId);
      expect((await openKinds(owner, transactionId)).map((alert) => alert.riskType)).toEqual(['PRICE_ADVERSE']);
      await alertModel.deleteMany({});

      // The source fails: the last good price is outdated, so nothing is raised from it.
      t.clock.advanceSeconds(1);
      t.priceSource.next = null;
      await refresh.refreshAll();
      await alerts.evaluateById(transactionId);
      expect(await openKinds(owner, transactionId)).toHaveLength(0);
    });

    it('is not raised from a converted price whose exchange rate is outdated', async () => {
      const { owner, transactionId } = await transactionIn('SOYBEANS');
      t.priceSource.next = [soybean(10_000)];
      t.rateSource.next = rate('1000');
      await refresh.refreshAll();
      t.clock.advanceSeconds(1);
      t.rateSource.next = null;
      await refresh.refreshAll();
      await alerts.evaluateById(transactionId);
      expect(await openKinds(owner, transactionId)).toHaveLength(0);
    });
  });
});
