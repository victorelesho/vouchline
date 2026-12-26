import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import { FindingBasis } from '../../../entities/domains/reports/finding-basis.enum.js';
import {
  MonitoringReport,
  type MonitoringReportDocument,
} from '../../../entities/domains/reports/monitoring-report.schema.js';
import { ReportStatus } from '../../../entities/domains/reports/report-status.enum.js';
import { shortfallBasisPoints, volume, type Volume } from '../../../money/volume.js';
import type { MonitoringReportLean } from './report-views.js';

/** What the published reports of a transaction say, worked out from the records (R12, R19, R33, R37). */
export interface VerificationFacts {
  /** Milestone ids a published, supported finding marks met (R37). */
  metMilestoneIds: ReadonlySet<string>;
  /** Monitoring date ids a published report answers. */
  doneMonitoringDateIds: ReadonlySet<string>;
  procurementComplete: boolean;
  /** The verified volume in whole kilograms, from the latest published report that states one (R33); null when none does. */
  verifiedKilograms: number | null;
  /** Visit date of the report that set it. */
  lastVerifiedDate: Date | null;
  reportCount: number;
}

export interface VerificationView {
  verifiedVolume: Volume | null;
  /** Verified as a share of expected, in basis points (can exceed 10000). Null until something is verified. */
  verifiedBasisPoints: number | null;
  /** The procurement shortfall (R20) in basis points, from the same figures; null until something is verified. Alerts use it in a later step. */
  shortfallBasisPoints: number | null;
  lastVerifiedDate: Date | null;
  procurementComplete: boolean;
  publishedReportCount: number;
}

/** A finding counts only if it is not merely stated (R10) and it has evidence behind it (R11). */
const isSupported = (finding: MonitoringReportLean['findings'][number]): boolean =>
  finding.basis !== FindingBasis.Stated && finding.evidenceIds.length > 0;

/** The published version that counts for each report: the highest version number (R13). */
export function currentVersions(published: readonly MonitoringReportLean[]): MonitoringReportLean[] {
  const latest = new Map<string, MonitoringReportLean>();
  for (const report of published) {
    const key = report._reportId.toHexString();
    const held = latest.get(key);
    if (!held || report.versionNumber > held.versionNumber) latest.set(key, report);
  }
  return [...latest.values()];
}

export function factsFrom(published: readonly MonitoringReportLean[]): VerificationFacts {
  const current = currentVersions(published);
  const metMilestoneIds = new Set<string>();
  const doneMonitoringDateIds = new Set<string>();
  let procurementComplete = false;
  let setter: { report: MonitoringReportLean; kilograms: number } | null = null;
  for (const report of current) {
    if (report._monitoringDateId) doneMonitoringDateIds.add(report._monitoringDateId.toHexString());
    let kilograms: number | null = null;
    for (const finding of report.findings.filter(isSupported)) {
      for (const id of finding.milestoneIds) metMilestoneIds.add(id.toHexString());
      if (finding.procurementComplete) procurementComplete = true;
      if (finding.volumeKilograms !== null) kilograms = (kilograms ?? 0) + finding.volumeKilograms;
    }
    if (kilograms === null) continue;
    // The latest visit sets the figure; a later publication breaks a tie (R33).
    const later =
      !setter ||
      report.visitDate.getTime() > setter.report.visitDate.getTime() ||
      (report.visitDate.getTime() === setter.report.visitDate.getTime() && report._id.toHexString() > setter.report._id.toHexString());
    if (later) setter = { report, kilograms };
  }
  return {
    metMilestoneIds,
    doneMonitoringDateIds,
    procurementComplete,
    verifiedKilograms: setter?.kilograms ?? null,
    lastVerifiedDate: setter?.report.visitDate ?? null,
    reportCount: current.length,
  };
}

export function toVerificationView(facts: VerificationFacts, expectedKilograms: number): VerificationView {
  const verified = facts.verifiedKilograms;
  return {
    verifiedVolume: verified === null ? null : volume(verified),
    verifiedBasisPoints: verified === null || expectedKilograms === 0 ? null : Number((BigInt(verified) * 10_000n) / BigInt(expectedKilograms)),
    shortfallBasisPoints: verified === null || expectedKilograms === 0 ? null : shortfallBasisPoints(volume(expectedKilograms), volume(verified)),
    lastVerifiedDate: facts.lastVerifiedDate,
    procurementComplete: facts.procurementComplete,
    publishedReportCount: facts.reportCount,
  };
}

/** Reads what the published reports of a transaction say. Only published, live versions count (R12). */
@Injectable()
export class VerificationReader {
  constructor(@InjectModel(MonitoringReport.name) private readonly reports: Model<MonitoringReportDocument>) {}

  async factsOf(transactionId: Types.ObjectId): Promise<VerificationFacts> {
    const published = await this.reports
      .find({ _transactionId: transactionId, status: ReportStatus.Published, archivedDateTime: null })
      .lean<MonitoringReportLean[]>();
    return factsFrom(published);
  }
}
