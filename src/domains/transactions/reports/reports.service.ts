import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model, type UpdateQuery } from 'mongoose';
import type { AuthenticatedUser } from '../../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../../database/transaction.service.js';
import { ActivityAction } from '../../../entities/domains/activity/activity-action.enum.js';
import { EvidenceFile, type EvidenceFileDocument } from '../../../entities/domains/reports/evidence-file.schema.js';
import { FindingBasis } from '../../../entities/domains/reports/finding-basis.enum.js';
import {
  MonitoringReport,
  type MonitoringReportDocument,
  type ReportActor,
} from '../../../entities/domains/reports/monitoring-report.schema.js';
import { ReportStatus } from '../../../entities/domains/reports/report-status.enum.js';
import { Milestone, type MilestoneDocument } from '../../../entities/domains/schedules/milestone.schema.js';
import {
  MonitoringDate,
  type MonitoringDateDocument,
} from '../../../entities/domains/schedules/monitoring-date.schema.js';
import {
  Transaction,
  type TransactionDocument,
} from '../../../entities/domains/transactions/transaction.schema.js';
import { ClockService } from '../../../time/clock.service.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { touchOpenTransaction } from './transaction-guard.js';
import { ActivityService } from '../../activity/activity.service.js';
import { invalidInput, invalidState, notFound, selfReview, staleRecord } from '../../domain-errors.js';
import { readVolume } from '../money-input.js';
import { assertOpen } from '../transaction-state.js';
import type { TransactionLean } from '../transaction-views.js';
import type { AmendReportDto, CreateReportDto, FindingDto, ReturnReportDto, UpdateReportDto } from './dto/report.dto.js';
import {
  toReportVersionView,
  type EvidenceFileLean,
  type MonitoringReportLean,
  type ReportVersionView,
} from './report-views.js';

type FindingValue = MonitoringReport['findings'][number];

/** A finding that reports a verified metric: a volume, procurement complete, or a milestone met. */
const reportsMetric = (finding: Pick<FindingValue, 'volumeKilograms' | 'procurementComplete' | 'milestoneIds'>): boolean =>
  finding.volumeKilograms !== null || finding.procurementComplete || finding.milestoneIds.length > 0;

/**
 * Monitoring reports (README sec. 2, R7 to R14, R32, R33). A report is recorded as a draft, verified by a
 * second person, then published; only then do investors and investees see it or does it change a figure
 * (R12). A published version is never edited: an amendment is a new version, and the earlier ones stay (R13).
 * Nobody who wrote or changed a version may verify or publish it (R8). Every step is in the activity history
 * and names who did it (R14). Reports are archived, never deleted.
 */
@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(MonitoringReport.name) private readonly reports: Model<MonitoringReportDocument>,
    @InjectModel(EvidenceFile.name) private readonly evidence: Model<EvidenceFileDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Milestone.name) private readonly milestones: Model<MilestoneDocument>,
    @InjectModel(MonitoringDate.name) private readonly monitoringDates: Model<MonitoringDateDocument>,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
    private readonly alerts: AlertsService,
  ) {}

  /** Every live version of every report of the transaction, newest visit first, drafts included (staff only). */
  async list(transactionId: string): Promise<ReportVersionView[]> {
    const transaction = await this.anyTransaction(transactionId);
    const [versions, files] = await Promise.all([
      this.reports.find({ _transactionId: transaction._id, archivedDateTime: null }).sort({ visitDate: -1, _reportId: -1, versionNumber: -1 }).lean<MonitoringReportLean[]>(),
      this.evidence.find({ _transactionId: transaction._id }).sort({ _id: 1 }).lean<EvidenceFileLean[]>(),
    ]);
    return this.viewsOf(versions, files);
  }

  /** What investors and investees may read (R12): every published version, newest visit first, with its evidence. Returns and drafts stay internal. */
  async publishedFor(transactionId: Types.ObjectId): Promise<ReportVersionView[]> {
    const [versions, files] = await Promise.all([
      this.reports.find({ _transactionId: transactionId, status: ReportStatus.Published, archivedDateTime: null }).sort({ visitDate: -1, _reportId: -1, versionNumber: -1 }).lean<MonitoringReportLean[]>(),
      this.evidence.find({ _transactionId: transactionId }).sort({ _id: 1 }).lean<EvidenceFileLean[]>(),
    ]);
    return this.viewsOf(versions, files).map((view) => ({ ...view, returns: [] }));
  }

  async create(actor: AuthenticatedUser, transactionId: string, dto: CreateReportDto): Promise<ReportVersionView> {
    const transaction = await this.openTransaction(transactionId);
    const visitDate = this.visitDateOf(transaction, dto.visitDate);
    const monitoringDateId = await this.monitoringDateOf(transaction, dto.monitoringDateId);
    const id = new Types.ObjectId();
    const findings = await this.findingsOf(transaction, id, dto.findings ?? []);
    const now = this.clock.now();
    await this.database.runTransaction(async (session) => {
      await this.guardTransaction(transaction._id, session);
      await this.reports.create(
        [
          {
            _id: id,
            _transactionId: transaction._id,
            _reportId: id,
            versionNumber: 1,
            visitDate,
            _monitoringDateId: monitoringDateId,
            summary: dto.summary?.trim() ?? '',
            findings,
            status: ReportStatus.Draft,
            contributorIds: [new Types.ObjectId(actor._userId)],
            recordedBy: this.actorOf(actor, now),
          },
        ],
        { session },
      );
      await this.record(actor, ActivityAction.ReportCreated, transaction._id, session);
    });
    return this.viewOf(id);
  }

  async update(actor: AuthenticatedUser, transactionId: string, versionId: string, dto: UpdateReportDto): Promise<ReportVersionView> {
    const transaction = await this.openTransaction(transactionId);
    const report = await this.findVersion(transaction, versionId);
    if (report.status !== ReportStatus.Draft) throw invalidState('Only a draft can be changed. A verified report must be returned to draft first.');
    const set: Record<string, unknown> = {};
    if (dto.visitDate !== undefined) set.visitDate = this.visitDateOf(transaction, dto.visitDate);
    if (dto.monitoringDateId !== undefined) set._monitoringDateId = await this.monitoringDateOf(transaction, dto.monitoringDateId ?? undefined);
    if (dto.summary !== undefined) set.summary = dto.summary.trim();
    if (dto.findings !== undefined) set.findings = await this.findingsOf(transaction, report._reportId, dto.findings);
    await this.change(report, dto.version, ReportStatus.Draft, { $set: set, $addToSet: { contributorIds: new Types.ObjectId(actor._userId) } }, async (session) => {
      await this.record(actor, ActivityAction.ReportUpdated, transaction._id, session);
    });
    return this.viewOf(report._id);
  }

  /** R7, R8, R10, R11: a second person confirms the report is sound. */
  async verify(actor: AuthenticatedUser, transactionId: string, versionId: string, version: number): Promise<ReportVersionView> {
    const transaction = await this.openTransaction(transactionId);
    const report = await this.findVersion(transaction, versionId);
    if (report.status !== ReportStatus.Draft) throw invalidState('Only a draft can be verified.');
    this.assertNotContributor(actor, report);
    this.assertReadyToVerify(report);
    const now = this.clock.now();
    await this.change(report, version, ReportStatus.Draft, { $set: { status: ReportStatus.Verified, verifiedBy: this.actorOf(actor, now) } }, async (session) => {
      await this.record(actor, ActivityAction.ReportVerified, transaction._id, session);
    });
    return this.viewOf(report._id);
  }

  /** R7: a verified report goes back to draft, with a reason, before it is published. */
  async returnToDraft(actor: AuthenticatedUser, transactionId: string, versionId: string, dto: ReturnReportDto): Promise<ReportVersionView> {
    const transaction = await this.openTransaction(transactionId);
    const report = await this.findVersion(transaction, versionId);
    if (report.status !== ReportStatus.Verified) throw invalidState('Only a verified report can be returned to draft.');
    const now = this.clock.now();
    await this.change(
      report,
      dto.version,
      ReportStatus.Verified,
      { $set: { status: ReportStatus.Draft, verifiedBy: null }, $push: { returns: { reason: dto.reason.trim(), by: this.actorOf(actor, now) } } },
      async (session) => {
        await this.record(actor, ActivityAction.ReportReturned, transaction._id, session);
      },
    );
    return this.viewOf(report._id);
  }

  /** R7, R12: from now on the report is visible to investors and investees, and counts towards figures and alerts. */
  async publish(actor: AuthenticatedUser, transactionId: string, versionId: string, version: number): Promise<ReportVersionView> {
    const transaction = await this.openTransaction(transactionId);
    const report = await this.findVersion(transaction, versionId);
    if (report.status !== ReportStatus.Verified) throw invalidState('Only a verified report can be published.');
    this.assertNotContributor(actor, report);
    const now = this.clock.now();
    await this.change(report, version, ReportStatus.Verified, { $set: { status: ReportStatus.Published, publishedBy: this.actorOf(actor, now) } }, async (session) => {
      await this.record(actor, ActivityAction.ReportPublished, transaction._id, session);
    });
    // R34, R41: a publication, including an amendment, re-evaluates the risks.
    await this.alerts.reevaluate(transaction._id);
    return this.viewOf(report._id);
  }

  /**
   * R13, R32: a new version of a published report, to correct a mistake in it. It starts as a draft with a copy
   * of the findings, and the earlier versions stay visible. A later visit is a new report, not an amendment.
   */
  async amend(actor: AuthenticatedUser, transactionId: string, versionId: string, dto: AmendReportDto): Promise<ReportVersionView> {
    const transaction = await this.openTransaction(transactionId);
    const source = await this.findVersion(transaction, versionId);
    if (source.status !== ReportStatus.Published) throw invalidState('Only a published report can be amended.');
    // Version numbers are never reused, so an archived draft still counts when numbering the next one.
    const [newest, highest] = await Promise.all([
      this.reports.findOne({ _reportId: source._reportId, archivedDateTime: null }).sort({ versionNumber: -1 }).select('versionNumber').lean(),
      this.reports.findOne({ _reportId: source._reportId }).sort({ versionNumber: -1 }).select('versionNumber').lean(),
    ]);
    if (newest && newest.versionNumber !== source.versionNumber) throw invalidState('Amend the latest version of this report.');
    const id = new Types.ObjectId();
    const now = this.clock.now();
    try {
      await this.database.runTransaction(async (session) => {
        await this.guardTransaction(transaction._id, session);
        await this.reports.create(
          [
            {
              _id: id,
              _transactionId: transaction._id,
              _reportId: source._reportId,
              versionNumber: (highest?.versionNumber ?? source.versionNumber) + 1,
              visitDate: source.visitDate,
              _monitoringDateId: source._monitoringDateId,
              summary: source.summary,
              findings: source.findings.map((finding) => ({ ...finding, _id: new Types.ObjectId() })),
              status: ReportStatus.Draft,
              contributorIds: [new Types.ObjectId(actor._userId)],
              recordedBy: this.actorOf(actor, now),
              amendmentReason: dto.reason.trim(),
            },
          ],
          { session },
        );
        await this.record(actor, ActivityAction.ReportAmended, transaction._id, session);
      });
    } catch (error) {
      // The unique index on open versions decides when two people amend at once.
      if ((error as { code?: number })?.code === 11000) throw invalidState('This report is already being amended.');
      throw error;
    }
    return this.viewOf(id);
  }

  /** A version that was never published can be set aside. It stays on record (nothing is deleted). */
  async archive(actor: AuthenticatedUser, transactionId: string, versionId: string, version: number): Promise<void> {
    const transaction = await this.openTransaction(transactionId);
    const report = await this.findVersion(transaction, versionId);
    if (report.status !== ReportStatus.Draft) throw invalidState('Only a draft can be archived. A published report stays on record.');
    await this.change(report, version, ReportStatus.Draft, { $set: { archivedDateTime: this.clock.now() } }, async (session) => {
      await this.record(actor, ActivityAction.ReportArchived, transaction._id, session);
    });
  }

  // ---- rules --------------------------------------------------------------

  /** R8: anyone who wrote or changed this version is refused, the owner included. */
  private assertNotContributor(actor: AuthenticatedUser, report: MonitoringReportLean): void {
    if (report.contributorIds.some((id) => id.toHexString() === actor._userId)) throw selfReview();
  }

  /** R10, R11: a finding that reports a verified metric needs evidence, and a stated one cannot report it. */
  private assertReadyToVerify(report: MonitoringReportLean): void {
    if (report.findings.length === 0) throw invalidInput('A report needs at least one finding before it can be verified.');
    for (const finding of report.findings) {
      if (finding.basis !== FindingBasis.Stated && reportsMetric(finding) && finding.evidenceIds.length === 0) {
        throw invalidInput('A finding that gives a volume, says procurement is complete or marks a milestone met needs at least one piece of evidence.');
      }
    }
  }

  // ---- building and reading ----------------------------------------------

  /** Reads typed findings into stored ones, refusing what the rules do not allow (R9, R10, R37). */
  private async findingsOf(transaction: TransactionLean, reportId: Types.ObjectId, dtos: readonly FindingDto[]): Promise<FindingValue[]> {
    const milestoneIds = new Set<string>();
    const evidenceIds = new Set<string>();
    for (const dto of dtos) {
      for (const id of dto.milestoneIds ?? []) milestoneIds.add(id);
      for (const id of dto.evidenceIds ?? []) evidenceIds.add(id);
    }
    const [milestones, evidence] = await Promise.all([
      this.milestones.countDocuments({ _id: { $in: [...milestoneIds].map((id) => new Types.ObjectId(id)) }, _transactionId: transaction._id, archivedDateTime: null }),
      this.evidence.countDocuments({ _id: { $in: [...evidenceIds].map((id) => new Types.ObjectId(id)) }, _reportId: reportId, archivedDateTime: null }),
    ]);
    if (milestones !== milestoneIds.size) throw invalidInput('A milestone in the findings does not belong to this transaction.');
    if (evidence !== evidenceIds.size) throw invalidInput('A piece of evidence in the findings does not belong to this report.');

    return dtos.map((dto) => {
      const milestoneRefs = [...new Set(dto.milestoneIds ?? [])].map((id) => new Types.ObjectId(id));
      const procurementComplete = dto.procurementComplete ?? false;
      if (dto.basis === FindingBasis.Stated && (procurementComplete || milestoneRefs.length > 0)) {
        throw invalidInput('A stated finding is unconfirmed, so it cannot say procurement is complete or mark a milestone met.');
      }
      const volume = dto.volumeInput === undefined ? null : readVolume('volumeInput', dto.volumeInput, dto.volumeUnit!);
      return {
        _id: new Types.ObjectId(),
        statement: dto.statement.trim(),
        basis: dto.basis,
        volumeKilograms: volume?.quantity ?? null,
        procurementComplete,
        milestoneIds: milestoneRefs,
        evidenceIds: [...new Set(dto.evidenceIds ?? [])].map((id) => new Types.ObjectId(id)),
      };
    });
  }

  private async viewOf(versionId: Types.ObjectId): Promise<ReportVersionView> {
    const report = (await this.reports.findById(versionId).lean<MonitoringReportLean>())!;
    const [siblings, files] = await Promise.all([
      this.reports.find({ _reportId: report._reportId, archivedDateTime: null }).lean<MonitoringReportLean[]>(),
      this.evidence.find({ _reportId: report._reportId }).sort({ _id: 1 }).lean<EvidenceFileLean[]>(),
    ]);
    return this.viewsOf(siblings, files).find((view) => view._id === versionId.toHexString())!;
  }

  /** Marks which version of each report is the one that counts, and attaches the evidence each version refers to. */
  private viewsOf(versions: MonitoringReportLean[], files: EvidenceFileLean[]): ReportVersionView[] {
    const latestPublished = new Map<string, number>();
    for (const version of versions) {
      if (version.status !== ReportStatus.Published) continue;
      const key = version._reportId.toHexString();
      latestPublished.set(key, Math.max(latestPublished.get(key) ?? 0, version.versionNumber));
    }
    return versions.map((version) => {
      const referenced = new Set(version.findings.flatMap((finding) => finding.evidenceIds.map((id) => id.toHexString())));
      const open = version.status !== ReportStatus.Published;
      const attached = files.filter(
        (file) =>
          file._reportId.equals(version._reportId) &&
          (referenced.has(file._id.toHexString()) || (open && file.archivedDateTime === null)),
      );
      const current = version.status === ReportStatus.Published && latestPublished.get(version._reportId.toHexString()) === version.versionNumber;
      return toReportVersionView(version, attached, current);
    });
  }

  // ---- shared -------------------------------------------------------------

  /** Applies a change only if the version is still the one the screen read and still in the expected status. */
  private async change(
    report: MonitoringReportLean,
    version: number,
    expectedStatus: ReportStatus,
    update: UpdateQuery<unknown>,
    alsoInTransaction: (session: ClientSession) => Promise<void>,
  ): Promise<void> {
    await this.database.runTransaction(async (session) => {
      await this.guardTransaction(report._transactionId, session);
      const changed = await this.reports.findOneAndUpdate(
        { _id: report._id, __v: version, status: expectedStatus, archivedDateTime: null },
        { ...update, $inc: { __v: 1 } } as never,
        { session, returnDocument: 'after' },
      );
      if (!changed) throw staleRecord();
      await alsoInTransaction(session);
    });
  }

  private guardTransaction(transactionId: Types.ObjectId, session: ClientSession): Promise<void> {
    return touchOpenTransaction(this.transactions, transactionId, this.clock.now(), session);
  }

  private visitDateOf(transaction: TransactionLean, value: string): Date {
    const date = new Date(value);
    if (date.getTime() < transaction.startDate.getTime()) {
      throw invalidInput("visitDate cannot be earlier than the transaction's start date.");
    }
    return date;
  }

  private async monitoringDateOf(transaction: TransactionLean, id: string | undefined): Promise<Types.ObjectId | null> {
    if (id === undefined) return null;
    const found = await this.monitoringDates.exists({ _id: id, _transactionId: transaction._id, archivedDateTime: null });
    if (!found) throw invalidInput('The scheduled monitoring date does not belong to this transaction.');
    return new Types.ObjectId(id);
  }

  private actorOf(actor: AuthenticatedUser, occurredDateTime: Date): ReportActor {
    return {
      _userId: new Types.ObjectId(actor._userId),
      firstName: actor.access.firstName,
      ...(actor.access.middleName ? { middleName: actor.access.middleName } : {}),
      lastName: actor.access.lastName,
      occurredDateTime,
    };
  }

  private async anyTransaction(id: string): Promise<TransactionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions.findById(id).lean<TransactionLean>();
    if (!transaction) throw notFound();
    return transaction;
  }

  private async openTransaction(id: string): Promise<TransactionLean> {
    const transaction = await this.anyTransaction(id);
    assertOpen(transaction);
    return transaction;
  }

  private async findVersion(transaction: TransactionLean, versionId: string): Promise<MonitoringReportLean> {
    if (!isValidObjectId(versionId)) throw notFound();
    const report = await this.reports.findOne({ _id: versionId, _transactionId: transaction._id, archivedDateTime: null }).lean<MonitoringReportLean>();
    if (!report) throw notFound();
    return report;
  }

  private record(actor: AuthenticatedUser, action: ActivityAction, transactionId: Types.ObjectId, session: ClientSession): Promise<void> {
    return this.activity.record(
      {
        _userId: new Types.ObjectId(actor._userId),
        _organizationId: new Types.ObjectId(actor.access._organizationId),
        action,
        _targetTransactionId: transactionId,
      },
      session,
    );
  }
}
