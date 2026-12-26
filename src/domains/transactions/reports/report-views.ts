import type { Types } from 'mongoose';
import type { EvidenceFileType } from '../../../entities/file-storage/evidence-file-type.enum.js';
import type { EvidenceFile } from '../../../entities/domains/reports/evidence-file.schema.js';
import type { FindingBasis } from '../../../entities/domains/reports/finding-basis.enum.js';
import type { MonitoringReport, ReportActor } from '../../../entities/domains/reports/monitoring-report.schema.js';
import type { ReportStatus } from '../../../entities/domains/reports/report-status.enum.js';
import { volume, type Volume } from '../../../money/volume.js';

type Stored<T> = T & { _id: Types.ObjectId; __v: number; createdAt: Date };
export type MonitoringReportLean = Stored<MonitoringReport>;
export type EvidenceFileLean = Stored<EvidenceFile>;

export interface ActorView {
  _userId: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  occurredDateTime: Date;
}

export interface EvidenceView {
  _id: string;
  fileName: string;
  contentType: EvidenceFileType;
  sizeBytes: number;
  uploadedBy: ActorView;
  archived: boolean;
}

export interface FindingView {
  _id: string;
  statement: string;
  basis: FindingBasis;
  /** False for a STATED finding: shown as unconfirmed, never a verified metric (R10). */
  confirmed: boolean;
  volume: Volume | null;
  procurementComplete: boolean;
  milestoneIds: string[];
  evidenceIds: string[];
}

/** One version of a report (R7, R13). */
export interface ReportVersionView {
  _id: string;
  _reportId: string;
  _transactionId: string;
  versionNumber: number;
  visitDate: Date;
  _monitoringDateId: string | null;
  summary: string;
  findings: FindingView[];
  status: ReportStatus;
  recordedBy: ActorView;
  verifiedBy: ActorView | null;
  publishedBy: ActorView | null;
  returns: Array<{ reason: string; by: ActorView }>;
  amendmentReason: string | null;
  /** The latest published version of its report: the one that counts (R12, R13). */
  current: boolean;
  evidence: EvidenceView[];
  version: number;
}

const actorView = (actor: ReportActor): ActorView => ({
  _userId: actor._userId.toHexString(),
  firstName: actor.firstName,
  ...(actor.middleName ? { middleName: actor.middleName } : {}),
  lastName: actor.lastName,
  occurredDateTime: actor.occurredDateTime,
});

export const toEvidenceView = (evidence: EvidenceFileLean): EvidenceView => ({
  _id: evidence._id.toHexString(),
  fileName: evidence.fileName,
  contentType: evidence.contentType,
  sizeBytes: evidence.sizeBytes,
  uploadedBy: actorView(evidence.uploadedBy),
  archived: evidence.archivedDateTime !== null,
});

/** A version with the evidence it refers to. `current` says whether it is the latest published version of its report. */
export function toReportVersionView(report: MonitoringReportLean, evidence: EvidenceFileLean[], current: boolean): ReportVersionView {
  return {
    _id: report._id.toHexString(),
    _reportId: report._reportId.toHexString(),
    _transactionId: report._transactionId.toHexString(),
    versionNumber: report.versionNumber,
    visitDate: report.visitDate,
    _monitoringDateId: report._monitoringDateId?.toHexString() ?? null,
    summary: report.summary,
    findings: report.findings.map((finding) => ({
      _id: finding._id.toHexString(),
      statement: finding.statement,
      basis: finding.basis,
      confirmed: finding.basis !== 'STATED',
      volume: finding.volumeKilograms === null ? null : volume(finding.volumeKilograms),
      procurementComplete: finding.procurementComplete,
      milestoneIds: finding.milestoneIds.map((id) => id.toHexString()),
      evidenceIds: finding.evidenceIds.map((id) => id.toHexString()),
    })),
    status: report.status,
    recordedBy: actorView(report.recordedBy),
    verifiedBy: report.verifiedBy ? actorView(report.verifiedBy) : null,
    publishedBy: report.publishedBy ? actorView(report.publishedBy) : null,
    returns: report.returns.map((entry) => ({ reason: entry.reason, by: actorView(entry.by) })),
    amendmentReason: report.amendmentReason,
    current,
    evidence: evidence.map(toEvidenceView),
    version: report.__v,
  };
}
