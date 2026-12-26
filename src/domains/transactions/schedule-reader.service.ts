import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { Instalment, type InstalmentDocument } from '../../entities/domains/schedules/instalment.schema.js';
import { Milestone, type MilestoneDocument } from '../../entities/domains/schedules/milestone.schema.js';
import {
  MonitoringDate,
  type MonitoringDateDocument,
} from '../../entities/domains/schedules/monitoring-date.schema.js';
import type { ClientSession } from '../../database/transaction.service.js';
import { businessCalendarDate } from '../../time/business-day.js';
import { ClockService } from '../../time/clock.service.js';
import { toVerificationView, VerificationReader } from './reports/verification-reader.service.js';
import { RepaymentReader } from './repayment-reader.service.js';
import { allocateRepaid } from './instalment-allocation.js';
import {
  toInstalmentView,
  toMilestoneView,
  toMonitoringDateView,
  type InstalmentLean,
  type InstalmentView,
  type MilestoneLean,
  type MilestoneView,
  type MonitoringDateLean,
  type MonitoringDateView,
  type ScheduleView,
} from './schedule-views.js';

/**
 * Reads the schedules of a transaction for the screens: staff, investors and
 * investees all use it, so the "overdue" calendar (today in the business
 * timezone) is worked out in one place. Which instalments a caller may see is
 * decided by the caller, through `positionIds`.
 */
@Injectable()
export class ScheduleReader {
  constructor(
    @InjectModel(Milestone.name) private readonly milestones: Model<MilestoneDocument>,
    @InjectModel(MonitoringDate.name) private readonly monitoringDates: Model<MonitoringDateDocument>,
    @InjectModel(Instalment.name) private readonly instalments: Model<InstalmentDocument>,
    private readonly clock: ClockService,
    private readonly repayments: RepaymentReader,
    private readonly verification: VerificationReader,
  ) {}

  today(): Date {
    return businessCalendarDate(this.clock.now());
  }

  /** `expectedKilograms` is the transaction's expected volume, so progress can be worked out beside the verified figure. */
  async forTransaction(transactionId: Types.ObjectId, expectedKilograms: number): Promise<ScheduleView> {
    const today = this.today();
    const [milestones, monitoringDates, facts] = await Promise.all([
      this.milestones.find({ _transactionId: transactionId, archivedDateTime: null }).sort({ dueDate: 1, _id: 1 }).lean<MilestoneLean[]>(),
      this.monitoringDates.find({ _transactionId: transactionId, archivedDateTime: null }).sort({ scheduledDate: 1, _id: 1 }).lean<MonitoringDateLean[]>(),
      this.verification.factsOf(transactionId),
    ]);
    return {
      milestones: milestones.map((milestone) => toMilestoneView(milestone, today, facts.metMilestoneIds.has(milestone._id.toHexString()))),
      monitoringDates: monitoringDates.map((date) => toMonitoringDateView(date, today, facts.doneMonitoringDateIds.has(date._id.toHexString()))),
      verification: toVerificationView(facts, expectedKilograms),
    };
  }

  /** One milestone as the screens see it, with whether a published report has met it. */
  async milestoneView(milestone: MilestoneLean): Promise<MilestoneView> {
    const facts = await this.verification.factsOf(milestone._transactionId);
    return toMilestoneView(milestone, this.today(), facts.metMilestoneIds.has(milestone._id.toHexString()));
  }

  async monitoringDateView(date: MonitoringDateLean): Promise<MonitoringDateView> {
    const facts = await this.verification.factsOf(date._transactionId);
    return toMonitoringDateView(date, this.today(), facts.doneMonitoringDateIds.has(date._id.toHexString()));
  }

  /**
   * The live instalments of the given positions, grouped by position id, each
   * with what it has been paid out of the position's net repayments (R23).
   */
  async instalmentsOf(
    positionIds: readonly Types.ObjectId[],
    repaid: ReadonlyMap<string, number>,
  ): Promise<Map<string, InstalmentView[]>> {
    const today = this.today();
    const found = await this.instalments
      .find({ _positionId: { $in: positionIds }, archivedDateTime: null })
      .sort({ dueDate: 1, _id: 1 })
      .lean<InstalmentLean[]>();
    const byPosition = new Map<string, InstalmentLean[]>();
    for (const instalment of found) {
      const key = instalment._positionId.toHexString();
      const list = byPosition.get(key);
      if (list) list.push(instalment);
      else byPosition.set(key, [instalment]);
    }
    const grouped = new Map<string, InstalmentView[]>();
    for (const [key, list] of byPosition) {
      const paid = allocateRepaid(list.map((instalment) => instalment.amount), repaid.get(key) ?? 0);
      grouped.set(key, list.map((instalment, index) => toInstalmentView(instalment, today, paid[index]!)));
    }
    return grouped;
  }

  /** One instalment as the screens see it, with what it has been paid. */
  async instalmentView(positionId: Types.ObjectId, instalmentId: Types.ObjectId): Promise<InstalmentView> {
    const repaid = await this.repayments.repaidByPosition([positionId]);
    const list = (await this.instalmentsOf([positionId], repaid)).get(positionId.toHexString()) ?? [];
    return list.find((view) => view._id === instalmentId.toHexString())!;
  }

  /** What is already scheduled for a position, read inside the caller's transaction. */
  async scheduledAmount(positionId: Types.ObjectId, session: ClientSession): Promise<number> {
    const live = await this.instalments
      .find({ _positionId: positionId, archivedDateTime: null })
      .session(session)
      .select('amount')
      .lean();
    return live.reduce((total, item) => total + item.amount, 0);
  }

  /** The earliest live date on any schedule of the transaction, so the start date is never moved past it. */
  async earliestDate(transactionId: Types.ObjectId): Promise<Date | null> {
    const [milestone, visit, instalment] = await Promise.all([
      this.milestones.findOne({ _transactionId: transactionId, archivedDateTime: null }).sort({ dueDate: 1 }).select('dueDate').lean(),
      this.monitoringDates.findOne({ _transactionId: transactionId, archivedDateTime: null }).sort({ scheduledDate: 1 }).select('scheduledDate').lean(),
      this.instalments.findOne({ _transactionId: transactionId, archivedDateTime: null }).sort({ dueDate: 1 }).select('dueDate').lean(),
    ]);
    const dates = [milestone?.dueDate, visit?.scheduledDate, instalment?.dueDate].filter((date): date is Date => !!date);
    return dates.length === 0 ? null : new Date(Math.min(...dates.map((date) => date.getTime())));
  }
}
