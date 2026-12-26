import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AlertRiskType, AlertSeverity, AlertStatus } from '../../../entities/domains/alerts/alert-risk-type.enum.js';
import { Alert, type AlertDocument } from '../../../entities/domains/alerts/alert.schema.js';
import { MonitoringReport, type MonitoringReportDocument } from '../../../entities/domains/reports/monitoring-report.schema.js';
import { ReportStatus } from '../../../entities/domains/reports/report-status.enum.js';
import { Transaction, type TransactionDocument } from '../../../entities/domains/transactions/transaction.schema.js';
import { paginateByCursor, readCursorLimit } from '../../../pagination/cursor.js';
import type { CursorQueryDto } from '../../../pagination/page-query.dto.js';
import { toAlertView, type AlertLean, type AlertView } from './alert-views.js';
import type { MonitoringReportLean } from '../reports/report-views.js';

/** How many of each list one page holds. The rest load a page at a time (backend.md 6.6). */
const PAGE_SIZE = 25;

/** Open alerts list HIGH severity first, then the rest, each newest first. The cursor names the group and the last record. */
const GROUPS = [
  { code: 'H', severity: AlertSeverity.High },
  { code: 'M', severity: AlertSeverity.Medium },
] as const;
export const ALERT_CURSOR = /^[HM]:[0-9a-f]{24}$/;

export interface TransactionLabel {
  _transactionId: string;
  investeeName: string;
  activity: string;
}

export interface ReportTask extends TransactionLabel {
  _reportId: string;
  _versionId: string;
  versionNumber: number;
  visitDate: Date;
  /** DRAFT waits for a reviewer to verify it; VERIFIED waits for a reviewer to publish it. */
  status: ReportStatus.Draft | ReportStatus.Verified;
  recordedByName: string;
}

export interface AlertTask extends TransactionLabel {
  alert: AlertView;
}

export interface TaskPage<T> {
  items: T[];
  /** Send as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
}

export interface TasksView {
  counts: { awaitingVerification: number; awaitingPublication: number; openAlerts: number; highAlerts: number; overdueMonitoring: number };
  awaitingReview: TaskPage<ReportTask>;
  openAlerts: TaskPage<AlertTask>;
}

/** What needs Vouchline's attention first (README sec. 4): reports awaiting review, overdue monitoring and open alerts. */
@Injectable()
export class TasksService {
  constructor(
    @InjectModel(Alert.name) private readonly alerts: Model<AlertDocument>,
    @InjectModel(MonitoringReport.name) private readonly reports: Model<MonitoringReportDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
  ) {}

  /** The live transactions: ids to scope every query, and the names shown beside each task. */
  private async liveTransactions() {
    const live = await this.transactions.find({ archivedDateTime: null }).select('_id investeeName activity').lean<Array<{ _id: Types.ObjectId; investeeName: string; activity: string }>>();
    const labels = new Map(live.map((item) => [item._id.toHexString(), { investeeName: item.investeeName, activity: item.activity }]));
    return {
      ids: live.map((item) => item._id),
      labelOf: (id: Types.ObjectId): TransactionLabel => ({ _transactionId: id.toHexString(), ...labels.get(id.toHexString())! }),
    };
  }

  async forStaff(): Promise<TasksView> {
    const { ids } = await this.liveTransactions();
    const openAlert = { _transactionId: { $in: ids }, status: AlertStatus.Open };
    const awaiting = { _transactionId: { $in: ids }, archivedDateTime: null };
    const [alerts, highAlerts, overdueMonitoring, drafts, verified, awaitingReview, openAlerts] = await Promise.all([
      this.alerts.countDocuments(openAlert),
      this.alerts.countDocuments({ ...openAlert, severity: AlertSeverity.High }),
      this.alerts.countDocuments({ ...openAlert, riskType: AlertRiskType.MonitoringOverdue }),
      this.reports.countDocuments({ ...awaiting, status: ReportStatus.Draft }),
      this.reports.countDocuments({ ...awaiting, status: ReportStatus.Verified }),
      this.reportPage({ limit: String(PAGE_SIZE) }),
      this.alertPage({ limit: String(PAGE_SIZE) }),
    ]);
    return { counts: { awaitingVerification: drafts, awaitingPublication: verified, openAlerts: alerts, highAlerts, overdueMonitoring }, awaitingReview, openAlerts };
  }

  /** Reports waiting for a reviewer, newest first, a page at a time. */
  async reportPage(query: CursorQueryDto): Promise<TaskPage<ReportTask>> {
    const { ids, labelOf } = await this.liveTransactions();
    const { limit, cursor } = readCursorLimit(query, PAGE_SIZE);
    const page = await paginateByCursor<MonitoringReportDocument, MonitoringReportLean>(this.reports, {
      filter: { _transactionId: { $in: ids }, archivedDateTime: null, status: { $in: [ReportStatus.Draft, ReportStatus.Verified] } },
      limit,
      ...(cursor ? { cursor } : {}),
    });
    return {
      items: page.items.map((report) => ({
        ...labelOf(report._transactionId),
        _reportId: report._reportId.toHexString(),
        _versionId: report._id.toHexString(),
        versionNumber: report.versionNumber,
        visitDate: report.visitDate,
        status: report.status as ReportStatus.Draft | ReportStatus.Verified,
        recordedByName: [report.recordedBy.firstName, report.recordedBy.lastName].join(' '),
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** Open alerts, HIGH severity first and newest first within each group, a page at a time. */
  async alertPage(query: { limit?: string; cursor?: string }): Promise<TaskPage<AlertTask>> {
    const { ids, labelOf } = await this.liveTransactions();
    const { limit } = readCursorLimit({ ...(query.limit ? { limit: query.limit } : {}) }, PAGE_SIZE);
    const start = query.cursor ? { group: GROUPS.findIndex((group) => group.code === query.cursor![0]), after: new Types.ObjectId(query.cursor.slice(2)) } : { group: 0, after: null };
    const found: AlertLean[] = [];
    for (let index = start.group; index < GROUPS.length && found.length <= limit; index += 1) {
      const filter = { _transactionId: { $in: ids }, status: AlertStatus.Open, severity: GROUPS[index]!.severity, ...(index === start.group && start.after ? { _id: { $lt: start.after } } : {}) };
      found.push(...(await this.alerts.find(filter).sort({ _id: -1 }).limit(limit + 1 - found.length).lean<AlertLean[]>()));
    }
    const items = found.slice(0, limit);
    const last = items[items.length - 1];
    const groupOf = (alert: AlertLean) => GROUPS.find((group) => group.severity === alert.severity)!.code;
    return {
      items: items.map((alert) => ({ ...labelOf(alert._transactionId), alert: toAlertView(alert) })),
      nextCursor: found.length > limit && last ? `${groupOf(last)}:${last._id.toHexString()}` : null,
    };
  }
}
