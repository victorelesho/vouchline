import type { Types } from 'mongoose';
import { AlertRiskType, type AlertSeverity, type AlertStatus, type RecommendationStatus } from '../../../entities/domains/alerts/alert-risk-type.enum.js';
import type { Alert } from '../../../entities/domains/alerts/alert.schema.js';
import type { Recommendation } from '../../../entities/domains/alerts/recommendation.schema.js';
import type { ReportActor } from '../../../entities/domains/reports/monitoring-report.schema.js';
import { money, type Money } from '../../../money/money.js';
import type { ActorView } from '../reports/report-views.js';

export type AlertLean = Alert & { _id: Types.ObjectId; __v: number; createdAt: Date };
export type RecommendationLean = Recommendation & { _id: Types.ObjectId; __v: number; createdAt: Date };

export interface AlertView {
  _id: string;
  _transactionId: string;
  riskType: AlertRiskType;
  severity: AlertSeverity;
  status: AlertStatus;
  /** R34: the gap has closed; a person still has to resolve it (R26). */
  readyToResolve: boolean;
  title: string;
  /** Written from the alert's own fields, so it never names or counts another investor's position (R27). */
  message: string;
  /** A calendar date: what was due or scheduled. */
  dueDate: Date | null;
  /** Still unpaid on the instalment (R23). Shown only to Vouchline, the investee and the investor whose repayment it is. */
  unpaid: Money | null;
  raisedDateTime: Date;
  resolvedBy: ActorView | null;
  resolutionNote: string | null;
  version: number;
}

export interface RecommendationView {
  _id: string;
  _transactionId: string;
  text: string;
  dueDate: Date | null;
  status: RecommendationStatus;
  createdBy: ActorView;
  doneBy: ActorView | null;
  version: number;
}

/** Basis points as a percentage, without floating point: 2000 is "20%", 1250 is "12.5%". */
export function formatPercent(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const hundredths = basisPoints % 100;
  if (hundredths === 0) return `${whole}%`;
  const digits = String(hundredths).padStart(2, '0').replace(/0$/, '');
  return `${whole}.${digits}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** A calendar date (midnight UTC) as "24 Dec 2026". */
const formatDay = (date: Date): string => `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;

const actorView = (actor: ReportActor): ActorView => ({
  _userId: actor._userId.toHexString(),
  firstName: actor.firstName,
  ...(actor.middleName ? { middleName: actor.middleName } : {}),
  lastName: actor.lastName,
  occurredDateTime: actor.occurredDateTime,
});

function words(alert: AlertLean): { title: string; message: string } {
  switch (alert.riskType) {
    case AlertRiskType.Shortfall:
      return {
        title: 'Procurement shortfall',
        message: `The verified volume is ${formatPercent(alert.shortfallBasisPoints ?? 0)} below the expected volume.`,
      };
    case AlertRiskType.MilestoneOverdue:
      return {
        title: 'Milestone overdue',
        message: `"${alert.subjectName ?? 'A milestone'}" is past its due date and no published report confirms it was met.`,
      };
    case AlertRiskType.RepaymentOverdue:
      return { title: 'Repayment overdue', message: 'A scheduled repayment is past its due date and not fully paid.' };
    case AlertRiskType.PriceAdverse:
      return {
        title: 'Adverse market price',
        message: `The market price (${alert.priceLabel ?? 'price'}, ${alert.priceDate ? formatDay(alert.priceDate) : 'undated'}) is ${formatPercent(alert.priceBelowBasisPoints ?? 0)} below the projected selling price.`,
      };
    case AlertRiskType.MonitoringOverdue:
      return { title: 'Monitoring overdue', message: 'A scheduled monitoring visit has passed with no published report.' };
  }
}

export function toAlertView(alert: AlertLean): AlertView {
  const { title, message } = words(alert);
  return {
    _id: alert._id.toHexString(),
    _transactionId: alert._transactionId.toHexString(),
    riskType: alert.riskType,
    severity: alert.severity,
    status: alert.status,
    readyToResolve: alert.readyToResolve,
    title,
    message,
    dueDate: alert.dueDate,
    unpaid: alert.unpaidAmount !== null && alert.currency ? money(alert.unpaidAmount, alert.currency) : null,
    raisedDateTime: alert.raisedDateTime,
    resolvedBy: alert.resolvedBy ? actorView(alert.resolvedBy) : null,
    resolutionNote: alert.resolutionNote,
    version: alert.__v,
  };
}

export function toRecommendationView(item: RecommendationLean): RecommendationView {
  return {
    _id: item._id.toHexString(),
    _transactionId: item._transactionId.toHexString(),
    text: item.text,
    dueDate: item.dueDate,
    status: item.status,
    createdBy: actorView(item.createdBy),
    doneBy: item.doneBy ? actorView(item.doneBy) : null,
    version: item.__v,
  };
}
