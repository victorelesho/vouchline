import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../../database/transaction.service.js';
import { ActivityAction } from '../../../entities/domains/activity/activity-action.enum.js';
import { EvidenceFile, type EvidenceFileDocument } from '../../../entities/domains/reports/evidence-file.schema.js';
import {
  MonitoringReport,
  type MonitoringReportDocument,
} from '../../../entities/domains/reports/monitoring-report.schema.js';
import { ReportStatus } from '../../../entities/domains/reports/report-status.enum.js';
import { Transaction, type TransactionDocument } from '../../../entities/domains/transactions/transaction.schema.js';
import type { FileStorage } from '../../../entities/file-storage/file-storage.interface.js';
import { inspectEvidence } from '../../../file-storage/evidence-inspector.js';
import { FILE_STORAGE } from '../../../file-storage/file-storage.constants.js';
import { ClockService } from '../../../time/clock.service.js';
import { touchOpenTransaction } from './transaction-guard.js';
import { ActivityService } from '../../activity/activity.service.js';
import { invalidInput, invalidState, notFound } from '../../domain-errors.js';
import { assertOpen } from '../transaction-state.js';
import type { TransactionLean } from '../transaction-views.js';
import { toEvidenceView, type EvidenceFileLean, type EvidenceView, type MonitoringReportLean } from './report-views.js';

export interface UploadedEvidence {
  buffer: Buffer;
  originalname: string;
}

export interface EvidenceDownload {
  bytes: Buffer;
  contentType: string;
  fileName: string;
}

const MAX_FILE_NAME_LENGTH = 150;

/** A name safe to show and to put in a download header: no folders, no control characters. */
function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, MAX_FILE_NAME_LENGTH);
  return cleaned || 'evidence';
}

/**
 * Evidence files for reports (README sec. 3, 7). Files are checked by their content, photos are shrunk,
 * and the file is stored privately: it is only ever read through here, after an access check (no public
 * link). If saving the record fails the stored file is removed, and a record is never deleted, so no file
 * is left without an owner.
 */
@Injectable()
export class EvidenceService {
  constructor(
    @InjectModel(EvidenceFile.name) private readonly evidence: Model<EvidenceFileDocument>,
    @InjectModel(MonitoringReport.name) private readonly reports: Model<MonitoringReportDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
  ) {}

  /** Adds a file to a draft report. The file is attached to a finding when the draft is saved. */
  async upload(actor: AuthenticatedUser, transactionId: string, versionId: string, file: UploadedEvidence | undefined): Promise<EvidenceView> {
    if (!file) throw invalidInput('Choose a file to upload.');
    const transaction = await this.openTransaction(transactionId);
    if (!isValidObjectId(versionId)) throw notFound();
    const report = await this.reports
      .findOne({ _id: versionId, _transactionId: transaction._id, archivedDateTime: null })
      .lean<MonitoringReportLean>();
    if (!report) throw notFound();
    if (report.status !== ReportStatus.Draft) throw invalidState('Evidence can only be added to a draft.');

    const inspected = await inspectEvidence(file.buffer);
    const storageKey = await this.storage.save({ bytes: inspected.bytes, extension: inspected.extension });
    const id = new Types.ObjectId();
    const now = this.clock.now();
    try {
      await this.database.runTransaction(async (session) => {
        await this.guardTransaction(transaction._id, session);
        await this.evidence.create(
          [
            {
              _id: id,
              _transactionId: transaction._id,
              _reportId: report._reportId,
              fileName: cleanFileName(file.originalname),
              contentType: inspected.contentType,
              sizeBytes: inspected.bytes.length,
              storageKey,
              uploadedBy: {
                _userId: new Types.ObjectId(actor._userId),
                firstName: actor.access.firstName,
                ...(actor.access.middleName ? { middleName: actor.access.middleName } : {}),
                lastName: actor.access.lastName,
                occurredDateTime: now,
              },
            },
          ],
          { session },
        );
        await this.record(actor, ActivityAction.EvidenceUploaded, transaction._id, session);
      });
    } catch (error) {
      // The record was not saved, so the file has no owner: take it out of storage again.
      await this.storage.remove(storageKey).catch(() => undefined);
      throw error;
    }
    return toEvidenceView((await this.evidence.findById(id).lean<EvidenceFileLean>())!);
  }

  /**
   * Sets a piece of evidence aside and takes it out of the draft findings. It is refused once a verified or
   * published version refers to it: those versions must keep the evidence they rest on (R11, R13).
   */
  async archive(actor: AuthenticatedUser, transactionId: string, evidenceId: string): Promise<void> {
    const transaction = await this.openTransaction(transactionId);
    if (!isValidObjectId(evidenceId)) throw notFound();
    const file = await this.evidence.findOne({ _id: evidenceId, _transactionId: transaction._id, archivedDateTime: null }).lean<EvidenceFileLean>();
    if (!file) throw notFound();
    await this.database.runTransaction(async (session) => {
      await this.guardTransaction(transaction._id, session);
      const kept = await this.reports.exists({
        _reportId: file._reportId,
        archivedDateTime: null,
        status: { $in: [ReportStatus.Verified, ReportStatus.Published] },
        'findings.evidenceIds': file._id,
      }).session(session);
      if (kept) throw invalidState('This evidence supports a verified or published version, so it must stay.');
      await this.reports.updateMany(
        { _reportId: file._reportId, status: ReportStatus.Draft, 'findings.evidenceIds': file._id },
        { $pull: { 'findings.$[].evidenceIds': file._id }, $inc: { __v: 1 } },
        { session },
      );
      await this.evidence.updateOne({ _id: file._id }, { $set: { archivedDateTime: this.clock.now() } }, { session });
      await this.record(actor, ActivityAction.EvidenceArchived, transaction._id, session);
    });
  }

  /** Staff read any evidence of an existing transaction, drafts included. */
  async readForStaff(transactionId: string, evidenceId: string): Promise<EvidenceDownload> {
    if (!isValidObjectId(transactionId) || !isValidObjectId(evidenceId)) throw notFound();
    const file = await this.evidence.findOne({ _id: evidenceId, _transactionId: new Types.ObjectId(transactionId) }).lean<EvidenceFileLean>();
    if (!file) throw notFound();
    return this.download(file);
  }

  /**
   * Investors and investees read only evidence that a published version of this transaction refers to
   * (R12). Whether they may see the transaction at all is checked by the caller first (R1, R2, R6).
   */
  async readPublished(transactionId: Types.ObjectId, evidenceId: string): Promise<EvidenceDownload> {
    if (!isValidObjectId(evidenceId)) throw notFound();
    const file = await this.evidence.findOne({ _id: evidenceId, _transactionId: transactionId }).lean<EvidenceFileLean>();
    if (!file) throw notFound();
    const published = await this.reports.exists({
      _transactionId: transactionId,
      status: ReportStatus.Published,
      archivedDateTime: null,
      'findings.evidenceIds': file._id,
    });
    if (!published) throw notFound();
    return this.download(file);
  }

  private async download(file: EvidenceFileLean): Promise<EvidenceDownload> {
    return { bytes: await this.storage.read(file.storageKey), contentType: file.contentType, fileName: file.fileName };
  }

  private guardTransaction(transactionId: Types.ObjectId, session: ClientSession): Promise<void> {
    return touchOpenTransaction(this.transactions, transactionId, this.clock.now(), session);
  }

  private async openTransaction(id: string): Promise<TransactionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions.findById(id).lean<TransactionLean>();
    if (!transaction) throw notFound();
    assertOpen(transaction);
    return transaction;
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
