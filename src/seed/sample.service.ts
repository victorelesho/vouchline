import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import type { AuthenticatedUser } from '../auth/access/session-access.js';
import { EvidenceService } from '../domains/transactions/reports/evidence.service.js';
import { ReportsService } from '../domains/transactions/reports/reports.service.js';
import { RecommendationsService } from '../domains/transactions/alerts/recommendations.service.js';
import { FindingBasis } from '../entities/domains/reports/finding-basis.enum.js';
import { MonitoringReport, type MonitoringReportDocument } from '../entities/domains/reports/monitoring-report.schema.js';
import { RoleCode } from '../entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../entities/domains/roles/role.schema.js';
import { UserStatus } from '../entities/domains/users/user-status.enum.js';
import { PriceReader } from '../domains/prices/price-reader.service.js';
import { PriceStatus } from '../domains/prices/price-policy.js';
import { PricesService } from '../domains/prices/prices.service.js';
import { PriceKind } from '../entities/domains/prices/price-kind.enum.js';
import { AgreementsService } from '../domains/transactions/agreements.service.js';
import { RepaymentsService } from '../domains/transactions/repayments.service.js';
import { SchedulesService } from '../domains/transactions/schedules.service.js';
import { TransactionsService } from '../domains/transactions/transactions.service.js';
import { Commodity } from '../entities/domains/commodities/commodity.enum.js';
import { OrganizationDomain } from '../entities/domains/organizations/organization-domain.enum.js';
import { Organization, type OrganizationDocument } from '../entities/domains/organizations/organization.schema.js';
import { MilestoneKind } from '../entities/domains/schedules/milestone-kind.enum.js';
import { Transaction, type TransactionDocument } from '../entities/domains/transactions/transaction.schema.js';
import { User, type UserDocument } from '../entities/domains/users/user.schema.js';
import { VolumeInputUnit } from '../money/volume.js';
import { ClockService } from '../time/clock.service.js';
import { businessCalendarDate } from '../time/business-day.js';

export interface SampleResult {
  /** Alpha's published report and its recommendation; 0 when they exist already or the officer and reviewer are not active yet. */
  reportsCreated: number;
  recommendationsCreated: number;
  pricesSet: number;
  organizationsCreated: number;
  transactionsCreated: number;
  transactionsSkipped: number;
}

interface Instalment {
  dayOffset: number;
  amount: string;
}

interface SampleTransaction {
  investor: string;
  investee: string;
  agreementReference: string;
  activity: string;
  commodity: Commodity;
  capital: string;
  volumeTonnes: string;
  procurementPrice: string;
  sellingPrice: string;
  startOffset: number;
  procurementDue: number;
  saleDue: number;
  monitoring: number;
  instalments: Instalment[];
  /** A repayment already received: how much and how many days ago (a negative offset). */
  repayment?: { amount: string; dayOffset: number };
}

/** README sec. 6 sample values. Every date is a day offset from the day the loader runs (T). */
const SAMPLE_ORGANIZATIONS = [
  { name: 'Investor A', domain: OrganizationDomain.Investor },
  { name: 'Investor B', domain: OrganizationDomain.Investor },
  { name: 'Alpha Commodities', domain: OrganizationDomain.Investee },
  { name: 'Horizon Trading', domain: OrganizationDomain.Investee },
  { name: 'Meridian Minerals', domain: OrganizationDomain.Investee },
];

/** README sec. 6: sesame is entered by hand and lithium ore is simulated. Soybeans has a live source, so no price is set for it. */
const SAMPLE_PRICES = [
  { commodity: Commodity.Sesame, kind: PriceKind.Manual as const, priceInput: '1200000' },
  { commodity: Commodity.LithiumOre, kind: PriceKind.Simulated as const, priceInput: '370000' },
];

/** A tiny fictional warehouse receipt, so the sample report has real evidence behind its observed finding (R11). */
const SAMPLE_RECEIPT = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const ALPHA = { investee: 'Alpha Commodities', activity: 'Sesame procurement and sale' };

const SAMPLE_TRANSACTIONS: SampleTransaction[] = [
  {
    investor: 'Investor A',
    investee: 'Alpha Commodities',
    agreementReference: 'SAMPLE-A-ALPHA',
    activity: 'Sesame procurement and sale',
    commodity: Commodity.Sesame,
    capital: '100000000',
    volumeTonnes: '100',
    procurementPrice: '1000000',
    sellingPrice: '1250000',
    startOffset: -90,
    procurementDue: -7,
    saleDue: 45,
    monitoring: 30,
    instalments: [
      { dayOffset: -10, amount: '20000000' },
      { dayOffset: 60, amount: '80000000' },
    ],
    repayment: { amount: '20000000', dayOffset: -10 },
  },
  {
    investor: 'Investor A',
    investee: 'Horizon Trading',
    agreementReference: 'SAMPLE-A-HORIZON',
    activity: 'Soybean procurement and sale',
    commodity: Commodity.Soybeans,
    capital: '50000000',
    volumeTonnes: '100',
    procurementPrice: '500000',
    sellingPrice: '620000',
    startOffset: -30,
    procurementDue: 30,
    saleDue: 75,
    monitoring: 14,
    instalments: [{ dayOffset: 90, amount: '50000000' }],
  },
  {
    investor: 'Investor B',
    investee: 'Meridian Minerals',
    agreementReference: 'SAMPLE-B-MERIDIAN',
    activity: 'Lithium ore procurement and sale',
    commodity: Commodity.LithiumOre,
    capital: '60000000',
    volumeTonnes: '200',
    procurementPrice: '300000',
    sellingPrice: '380000',
    startOffset: -60,
    procurementDue: 20,
    saleDue: 80,
    monitoring: 10,
    instalments: [
      { dayOffset: -5, amount: '10000000' },
      { dayOffset: 100, amount: '50000000' },
    ],
    repayment: { amount: '10000000', dayOffset: -5 },
  },
];

/**
 * `npm run seed:sample`: the README's sample organizations and transactions, entered through the same
 * services as real entries, so every rule applies. It creates organizations without users. Running it
 * again changes nothing: a transaction that already exists (same investee and activity) is skipped.
 * Alpha's report and recommendation are added once the monitoring officer and reviewer are active. That one step stores
 * a tiny sample receipt through the configured file storage.
 */
@Injectable()
export class SampleService {
  constructor(
    @InjectModel(Organization.name) private readonly organizations: Model<OrganizationDocument>,
    @InjectModel(Transaction.name) private readonly transactionModel: Model<TransactionDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly transactions: TransactionsService,
    private readonly schedules: SchedulesService,
    private readonly agreements: AgreementsService,
    private readonly repayments: RepaymentsService,
    private readonly prices: PricesService,
    private readonly priceReader: PriceReader,
    private readonly reports: ReportsService,
    private readonly evidence: EvidenceService,
    private readonly recommendations: RecommendationsService,
    @InjectModel(Role.name) private readonly roles: Model<RoleDocument>,
    @InjectModel(MonitoringReport.name) private readonly reportModel: Model<MonitoringReportDocument>,
    private readonly clock: ClockService,
  ) {}

  async run(options: { withoutAlphaRepayment: boolean }): Promise<SampleResult> {
    const actor = await this.ownerActor();
    const today = businessCalendarDate(this.clock.now());
    const day = (offset: number) => new Date(today.getTime() + offset * 86_400_000).toISOString();

    const ids = new Map<string, Types.ObjectId>();
    let organizationsCreated = 0;
    for (const sample of SAMPLE_ORGANIZATIONS) {
      let found = await this.organizations.findOne({ name: sample.name }).collation({ locale: 'en', strength: 2 }).lean();
      if (!found) {
        found = (await this.organizations.create(sample)).toObject();
        organizationsCreated += 1;
      }
      if (found.domain !== sample.domain) throw new Error(`"${sample.name}" already exists as a different kind of organization.`);
      ids.set(sample.name, found._id);
    }

    let transactionsCreated = 0;
    let transactionsSkipped = 0;
    for (const sample of SAMPLE_TRANSACTIONS) {
      const investeeId = ids.get(sample.investee)!;
      const exists = await this.transactionModel.exists({ _investeeOrganizationId: investeeId, activity: sample.activity });
      if (exists) {
        transactionsSkipped += 1;
        continue;
      }
      const created = await this.transactions.create(actor, {
        _investeeOrganizationId: investeeId.toString(),
        activity: sample.activity,
        commodity: sample.commodity,
        startDate: day(sample.startOffset),
        expectedVolumeInput: sample.volumeTonnes,
        expectedVolumeUnit: VolumeInputUnit.Tonne,
        procurementPriceInput: sample.procurementPrice,
        projectedSellingPriceInput: sample.sellingPrice,
        shortfallThresholdBasisPoints: 1000,
      });
      const investorId = ids.get(sample.investor)!.toString();
      const position = await this.transactions.addPosition(actor, created._id, { _investorOrganizationId: investorId, capitalInput: sample.capital });
      await this.agreements.create(actor, created._id, {
        _investorOrganizationId: investorId,
        reference: sample.agreementReference,
        startDate: day(sample.startOffset),
      });
      await this.schedules.addMilestone(actor, created._id, { name: 'Procurement complete', kind: MilestoneKind.Procurement, dueDate: day(sample.procurementDue) });
      await this.schedules.addMilestone(actor, created._id, { name: 'Sale complete', kind: MilestoneKind.Sale, dueDate: day(sample.saleDue) });
      await this.schedules.addMonitoringDate(actor, created._id, { scheduledDate: day(sample.monitoring) });
      for (const instalment of sample.instalments) {
        await this.schedules.addInstalment(actor, created._id, position._id, { dueDate: day(instalment.dayOffset), amountInput: instalment.amount });
      }
      const skipRepayment = options.withoutAlphaRepayment && sample.investee === 'Alpha Commodities';
      if (sample.repayment && !skipRepayment) {
        await this.repayments.record(actor, created._id, position._id, { amountInput: sample.repayment.amount, repaymentDate: day(sample.repayment.dayOffset) });
      }
      transactionsCreated += 1;
    }
    // A price someone has already entered is never overwritten.
    let pricesSet = 0;
    for (const price of SAMPLE_PRICES) {
      if ((await this.priceReader.priceOf(price.commodity)).status !== PriceStatus.Unavailable) continue;
      await this.prices.set(actor, price.commodity, { kind: price.kind, priceInput: price.priceInput });
      pricesSet += 1;
    }
    const alpha = await this.alphaReport(day);
    return { reportsCreated: alpha.reports, recommendationsCreated: alpha.recommendations, pricesSet, organizationsCreated, transactionsCreated, transactionsSkipped };
  }

  /**
   * README sec. 6: Alpha's published report, 80 t observed (with a receipt) and 20 t only stated, and a
   * recommendation about the 20 t. It is written by the monitoring officer and verified and published by the
   * reviewer, so the history shows who did what. It waits until both are active (the sample loads after they
   * accept their invitations), and does nothing when Alpha already has a report.
   */
  private async alphaReport(day: (offset: number) => string): Promise<{ reports: number; recommendations: number }> {
    const none = { reports: 0, recommendations: 0 };
    const investee = await this.organizations.findOne({ name: ALPHA.investee }).lean();
    const transaction = investee ? await this.transactionModel.findOne({ _investeeOrganizationId: investee._id, activity: ALPHA.activity }).lean() : null;
    if (!transaction || (await this.reportModel.exists({ _transactionId: transaction._id }))) return none;
    const officer = await this.staffActor(RoleCode.MonitoringOfficer);
    const reviewer = await this.staffActor(RoleCode.Reviewer);
    if (!officer || !reviewer) return none;

    const transactionId = transaction._id.toString();
    const draft = await this.reports.create(officer, transactionId, { visitDate: day(-3), summary: 'Warehouse visit (fictional sample).' });
    const file = await this.evidence.upload(officer, transactionId, draft._id, { buffer: SAMPLE_RECEIPT, originalname: 'sample-warehouse-receipt.pdf' });
    const saved = await this.reports.update(officer, transactionId, draft._id, {
      version: draft.version,
      findings: [
        { statement: 'Sesame counted in the warehouse.', basis: FindingBasis.Observed, volumeInput: '80', volumeUnit: VolumeInputUnit.Tonne, procurementComplete: false, evidenceIds: [file._id] },
        { statement: 'Supplier will deliver the remaining 20 t.', basis: FindingBasis.Stated, volumeInput: '20', volumeUnit: VolumeInputUnit.Tonne },
      ],
    });
    const verified = await this.reports.verify(reviewer, transactionId, draft._id, saved.version);
    await this.reports.publish(reviewer, transactionId, draft._id, verified.version);
    await this.recommendations.create(officer, transactionId, { text: 'Provide proof of delivery for the remaining 20 t.', dueDate: day(14) });
    return { reports: 1, recommendations: 1 };
  }

  /** An active staff member with the given role, acting as themselves; null until they exist. */
  private async staffActor(code: RoleCode): Promise<AuthenticatedUser | null> {
    const role = await this.roles.findOne({ code }).lean();
    const user = role ? await this.users.findOne({ _roleId: role._id, status: UserStatus.Active }).sort({ _id: 1 }).lean() : null;
    if (!user) return null;
    const organization = await this.organizations.findById(user._organizationId).lean();
    if (!organization) return null;
    return {
      _userId: user._id.toString(),
      access: {
        firstName: user.firstName,
        ...(user.middleName ? { middleName: user.middleName } : {}),
        lastName: user.lastName,
        email: user.email,
        isOwner: false,
        _organizationId: organization._id.toString(),
        organizationName: organization.name,
        domain: organization.domain,
        permissions: [],
        permissionsComputedDateTime: this.clock.now().toISOString(),
      },
    };
  }

  /** Entries are made by the owner, so the history shows who made them. */
  private async ownerActor(): Promise<AuthenticatedUser> {
    const owner = await this.users.findOne({ isOwner: true }).lean();
    if (!owner) throw new Error('There is no owner yet. Run `npm run seed` first.');
    const organization = await this.organizations.findById(owner._organizationId).lean();
    if (!organization) throw new Error('The owner has no organization.');
    return {
      _userId: owner._id.toString(),
      access: {
        firstName: owner.firstName,
        lastName: owner.lastName,
        email: owner.email,
        isOwner: true,
        _organizationId: organization._id.toString(),
        organizationName: organization.name,
        domain: organization.domain,
        permissions: [],
        permissionsComputedDateTime: this.clock.now().toISOString(),
      },
    };
  }
}
