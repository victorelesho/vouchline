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
import { SampleService } from '../src/seed/sample.service.js';
import { ClockService } from '../src/time/clock.service.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';

describe('the sample data loader (README sec. 6)', () => {
  let t: TestApp;
  let sample: SampleService;
  let organizations: Model<OrganizationDocument>;
  let transactions: Model<TransactionDocument>;
  let users: Model<UserDocument>;
  let activity: Model<ActivityRecordDocument>;
  const others: Model<unknown>[] = [];

  beforeAll(async () => {
    t = await createTestApp();
    const get = <T>(token: unknown) => t.moduleRef.get<T>(token as never, { strict: false });
    organizations = get(getModelToken(Organization.name));
    transactions = get(getModelToken(Transaction.name));
    users = get(getModelToken(User.name));
    activity = get(getModelToken(ActivityRecord.name));
    for (const model of [Position, Agreement, Milestone, MonitoringDate, Instalment, RepaymentEntry]) {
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
      get(ClockService),
    );
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all([organizations, transactions, users, ...others].map((model) => (model as Model<unknown>).deleteMany({})));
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
    expect(await sample.run({ withoutAlphaRepayment: false })).toEqual({ organizationsCreated: 5, transactionsCreated: 3, transactionsSkipped: 0 });
    expect(await exposureOf('Investor A')).toBe(130_000_000_00);
    expect(await exposureOf('Investor B')).toBe(50_000_000_00);
  });

  it('is safe to run again: nothing is created twice', async () => {
    await sample.run({ withoutAlphaRepayment: false });
    expect(await sample.run({ withoutAlphaRepayment: false })).toEqual({ organizationsCreated: 0, transactionsCreated: 0, transactionsSkipped: 3 });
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
