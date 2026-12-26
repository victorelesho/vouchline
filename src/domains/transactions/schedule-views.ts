import type { Types } from 'mongoose';
import type { Instalment } from '../../entities/domains/schedules/instalment.schema.js';
import type { Milestone } from '../../entities/domains/schedules/milestone.schema.js';
import type { MonitoringDate } from '../../entities/domains/schedules/monitoring-date.schema.js';
import { money, type Money } from '../../money/money.js';
import type { VerificationView } from './reports/verification-reader.service.js';

type Stored<T> = T & { _id: Types.ObjectId; __v: number; createdAt: Date };
export type MilestoneLean = Stored<Milestone>;
export type MonitoringDateLean = Stored<MonitoringDate>;
export type InstalmentLean = Stored<Instalment>;

export interface MilestoneView {
  _id: string;
  name: string;
  kind: string;
  dueDate: Date;
  /** Met only when a published report says so (R37). */
  met: boolean;
  /** Past its due date and not met, by today's date in the business timezone. Display only. */
  overdue: boolean;
  version: number;
}

export interface MonitoringDateView {
  _id: string;
  scheduledDate: Date;
  /** Done when a published report answers it. */
  done: boolean;
  overdue: boolean;
  version: number;
}

export interface InstalmentView {
  _id: string;
  _positionId: string;
  dueDate: Date;
  amount: Money;
  /** Calculated from the position's repayments in due-date order, never typed (R19, R23). */
  paid: Money;
  overdue: boolean;
  version: number;
}

export interface ScheduleView {
  milestones: MilestoneView[];
  monitoringDates: MonitoringDateView[];
  /** What the published reports say: verified volume, procurement, last verified date (R12, R33, R37). */
  verification: VerificationView;
}

/** `today` is a calendar date (midnight UTC), the same form as every `...Date` field. */
const isPast = (date: Date, today: Date): boolean => date.getTime() < today.getTime();

export function toMilestoneView(milestone: MilestoneLean, today: Date, met = false): MilestoneView {
  return {
    _id: milestone._id.toHexString(),
    name: milestone.name,
    kind: milestone.kind,
    dueDate: milestone.dueDate,
    met,
    overdue: !met && isPast(milestone.dueDate, today),
    version: milestone.__v,
  };
}

export function toMonitoringDateView(date: MonitoringDateLean, today: Date, done = false): MonitoringDateView {
  return {
    _id: date._id.toHexString(),
    scheduledDate: date.scheduledDate,
    done,
    overdue: !done && isPast(date.scheduledDate, today),
    version: date.__v,
  };
}

/** `paidAmount` is this instalment's share of what the position has received back (R23). */
export function toInstalmentView(instalment: InstalmentLean, today: Date, paidAmount: number): InstalmentView {
  return {
    _id: instalment._id.toHexString(),
    _positionId: instalment._positionId.toHexString(),
    dueDate: instalment.dueDate,
    amount: money(instalment.amount, instalment.currency),
    paid: money(paidAmount, instalment.currency),
    // R23: past due and not fully paid.
    overdue: paidAmount < instalment.amount && isPast(instalment.dueDate, today),
    version: instalment.__v,
  };
}
