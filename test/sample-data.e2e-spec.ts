import { Commodity } from '../src/entities/domains/commodities/commodity.enum.js';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgreementsService } from '../src/domains/transactions/agreements.service.js';
import { RepaymentsService } from '../src/domains/transactions/repayments.service.js';
import { SchedulesService } from '../src/domains/transactions/schedules.service.js';
import { TransactionsService } from '../src/domains/transactions/transactions.service.js';
import { ActivityRecord, type ActivityRecordDocument } from '../src/entities/domains/activity/activity-record.schema.js';
import { Agreement } from '../src/entities/domains/agreements/agreement.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { Organization, type OrganizationDocument } from '../src/entities/domains/organizations/organization.schema.js';
import { RepaymentEntry } from '../src/entities/domains/repayments/repayment-entry.schema.js';
import { Instalment } from '../src/entities/domains/schedules/instalment.schema.js';
import { Milestone } from '../src/entities/domains/schedules/milestone.schema.js';
import { MonitoringDate } from '../src/entities/domains/schedules/monitoring-date.schema.js';
import { Position } from '../src/entities/domains/transactions/position.schema.js';
import { Transaction, type TransactionDocument } from '../src/entities/domains/transactions/transaction.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { PriceReader } from '../src/domains/prices/price-reader.service.js';
import { PricesService } from '../src/domains/prices/prices.service.js';
import { CommodityPrice } from '../src/entities/domains/prices/commodity-price.schema.js';
import { EvidenceService } from '../src/domains/transactions/reports/evidence.service.js';
import { ReportsService } from '../src/domains/transactions/reports/reports.service.js';
import { RecommendationsService } from '../src/domains/transactions/alerts/recommendations.service.js';
import { Alert } from '../src/entities/domains/alerts/alert.schema.js';
import { Recommendation } from '../src/entities/domains/alerts/recommendation.schema.js';
import { EvidenceFile } from '../src/entities/domains/reports/evidence-file.schema.js';
import { MonitoringReport } from '../src/entities/domains/reports/monitoring-report.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { SEEDED_ROLES } from '../src/entities/domains/roles/seeded-roles.js';
import { SampleService } from '../src/seed/sample.service.js';
import { ClockService } from '../src/time/clock.service.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';

describe('the sample data loader (README sec. 6)', () => {
  let t: TestApp;
  let sample: SampleService;
  let organizations: Model<OrganizationDocument>;
  let transactions: Model<TransactionDocument>;
  let users: Model<UserDocument>;
  let roles: Model<RoleDocument>;
  let activity: Model<ActivityRecordDocument>;
  const others: Model<unknown>[] = [];

  beforeAll(async () => {
    t = await createTestApp();
    const get = <T>(token: unknown) => t.moduleRef.get<T>(token as never, { strict: false });
    organizations = get(getModelToken(Organization.name));
    transactions = get(getModelToken(Transaction.name));
    users = get(getModelToken(User.name));
    roles = get(getModelToken(Role.name));
    activity = get(getModelToken(ActivityRecord.name));
    for (const model of [Position, Agreement, Milestone, MonitoringDate, Instalment, RepaymentEntry, CommodityPrice, MonitoringReport, EvidenceFile, Alert, Recommendation]) {
      others.push(get<Model<unknown>>(getModelToken(model.name)));
    }
    sample = new SampleService(
      organizations,
      transactions,
      users,
      get(TransactionsService),
      get(SchedulesService),
      get(AgreementsService),
      get(RepaymentsService),
      get(PricesService),
      get(PriceReader),
      get(ReportsService),
      get(EvidenceService),
      get(RecommendationsService),
      roles,
      get(getModelToken(MonitoringReport.name)),
      get(ClockService),
    );
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    t.storage.files.clear();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all([organizations, transactions, users, roles, ...others].map((model) => (model as Model<unknown>).deleteMany({})));
    const vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    await users.create({
      firstName: 'Olu',
      lastName: 'Owner',
      email: 'owner@vouchline.test',
      phoneNumber: '0000000000',
      passwordHash: 'x',
      status: UserStatus.Active,
      _organizationId: vouchline._id,
      isOwner: true,
    });
  });

  const exposureOf = async (name: string) => {
    const service = t.moduleRef.get(TransactionsService, { strict: false });
    const investor = (await organizations.findOne({ name }))!;
    return (await service.investorExposure(investor._id.toString())).totals.outstanding.amount;
  };

  it('creates the five organizations and three transactions, with exposure of NGN 130m for Investor A and NGN 50m for Investor B', async () => {
    expect(await sample.run({ withoutAlphaRepayment: false })).toEqual({ reportsCreated: 0, recommendationsCreated: 0, pricesSet: 2, organizationsCreated: 5, transactionsCreated: 3, transactionsSkipped: 0 });
    expect(await exposureOf('Investor A')).toBe(130_000_000_00);
    expect(await exposureOf('Investor B')).toBe(50_000_000_00);
  });

  it('README sec. 6: sesame is a MANUAL N1,200,000 and lithium ore a SIMULATED N370,000; soybeans is left to its live source', async () => {
    await sample.run({ withoutAlphaRepayment: false });
    const reader = t.moduleRef.get(PriceReader, { strict: false });
    expect(await reader.priceOf(Commodity.Sesame)).toMatchObject({ label: 'MANUAL', price: { amount: 120_000_000 } });
    expect(await reader.priceOf(Commodity.LithiumOre)).toMatchObject({ label: 'SIMULATED', price: { amount: 37_000_000 } });
    expect(await reader.priceOf(Commodity.Soybeans)).toMatchObject({ status: 'UNAVAILABLE', price: null });
  });

  describe("Alpha's report, once the officer and reviewer are active", () => {
    const addStaff = async () => {
      await roles.create(SEEDED_ROLES.map((role) => ({ ...role })));
      const vouchline = (await organizations.findOne({ name: 'Vouchline' }))!;
      const officer = (await roles.findOne({ code: RoleCode.MonitoringOfficer }))!;
      const reviewer = (await roles.findOne({ code: RoleCode.Reviewer }))!;
      const person = { lastName: 'Person', phoneNumber: '0000000000', passwordHash: 'x', status: UserStatus.Active, _organizationId: vouchline._id };
      await users.create([
        { ...person, firstName: 'Tunde', email: 'officer@vouchline.test', _roleId: officer._id },
        { ...person, firstName: 'Ngozi', email: 'reviewer@vouchline.test', _roleId: reviewer._id },
      ]);
    };

    it('README sec. 6: publishes 80 t of 100 t with evidence, raising the 20% shortfall and the overdue procurement milestone, and one recommendation', async () => {
      await sample.run({ withoutAlphaRepayment: false });
      await addStaff();
      const result = await sample.run({ withoutAlphaRepayment: false });
      expect(result).toMatchObject({ reportsCreated: 1, recommendationsCreated: 1, transactionsCreated: 0 });
      const alpha = (await organizations.findOne({ name: 'Alpha Commodities' }))!;
      const transaction = (await transactions.findOne({ _investeeOrganizationId: alpha._id }))!;
      const report = (await t.moduleRef.get(getModelToken(MonitoringReport.name), { strict: false }).findOne({ _transactionId: transaction._id }).lean()) as { status: string; recordedBy: { firstName: string }; verifiedBy: { firstName: string }; publishedBy: { firstName: string } };
      expect(report).toMatchObject({ status: 'PUBLISHED', recordedBy: { firstName: 'Tunde' }, verifiedBy: { firstName: 'Ngozi' }, publishedBy: { firstName: 'Ngozi' } });
      const alerts = (await t.moduleRef.get(getModelToken(Alert.name), { strict: false }).find({ _transactionId: transaction._id, status: 'OPEN' }).lean()) as Array<{ riskType: string; severity: string; shortfallBasisPoints: number | null; subjectName: string | null }>;
      expect(alerts.find((alert) => alert.riskType === 'SHORTFALL')).toMatchObject({ shortfallBasisPoints: 2000, severity: 'HIGH' });
      expect(alerts.find((alert) => alert.riskType === 'MILESTONE_OVERDUE')).toMatchObject({ subjectName: 'Procurement complete' });
      expect(await t.moduleRef.get(getModelToken(Recommendation.name), { strict: false }).countDocuments({ _transactionId: transaction._id })).toBe(1);
      expect(t.storage.files.size).toBe(1);
    });

    it('is safe to run again: a second run adds no report and no file', async () => {
      await sample.run({ withoutAlphaRepayment: false });
      await addStaff();
      await sample.run({ withoutAlphaRepayment: false });
      expect(await sample.run({ withoutAlphaRepayment: false })).toMatchObject({ reportsCreated: 0, recommendationsCreated: 0 });
      expect(t.storage.files.size).toBe(1);
    });
  });

  it('is safe to run again: nothing is created twice', async () => {
    await sample.run({ withoutAlphaRepayment: false });
    expect(await sample.run({ withoutAlphaRepayment: false })).toEqual({ reportsCreated: 0, recommendationsCreated: 0, pricesSet: 0, organizationsCreated: 0, transactionsCreated: 0, transactionsSkipped: 3 });
    expect(await transactions.countDocuments()).toBe(3);
  });

  it("leaves out only Alpha's repayment with --without-alpha-repayment", async () => {
    await sample.run({ withoutAlphaRepayment: true });
    expect(await exposureOf('Investor A')).toBe(150_000_000_00);
    expect(await exposureOf('Investor B')).toBe(50_000_000_00);
  });

  it('refuses to run before the owner exists', async () => {
    await users.deleteMany({});
    await expect(sample.run({ withoutAlphaRepayment: false })).rejects.toThrow(/seed/);
  });
});
