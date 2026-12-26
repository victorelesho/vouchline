import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model, type UpdateQuery } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../database/transaction.service.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import { Instalment, type InstalmentDocument } from '../../entities/domains/schedules/instalment.schema.js';
import { MilestoneKind } from '../../entities/domains/schedules/milestone-kind.enum.js';
import { Milestone, type MilestoneDocument } from '../../entities/domains/schedules/milestone.schema.js';
import {
  MonitoringDate,
  type MonitoringDateDocument,
} from '../../entities/domains/schedules/monitoring-date.schema.js';
import { Position, type PositionDocument } from '../../entities/domains/transactions/position.schema.js';
import {
  Transaction,
  type TransactionDocument,
} from '../../entities/domains/transactions/transaction.schema.js';
import { compareMoney, money, sumMoney } from '../../money/money.js';
import { ClockService } from '../../time/clock.service.js';
import { AlertsService } from './alerts/alerts.service.js';
import { ActivityService } from '../activity/activity.service.js';
import { invalidInput, invalidState, notFound, staleRecord } from '../domain-errors.js';
import type {
  CreateInstalmentDto,
  CreateMilestoneDto,
  CreateMonitoringDateDto,
  UpdateInstalmentDto,
  UpdateMilestoneDto,
  UpdateMonitoringDateDto,
} from './dto/schedule.dto.js';
import { readPositiveMoney } from './money-input.js';
import { ScheduleReader } from './schedule-reader.service.js';
import {
  type InstalmentLean,
  type InstalmentView,
  type MilestoneLean,
  type MilestoneView,
  type MonitoringDateLean,
  type MonitoringDateView,
} from './schedule-views.js';
import { assertOpen } from './transaction-state.js';
import type { PositionLean, TransactionLean } from './transaction-views.js';

// Milestones, monitoring dates and instalments share the same archive and version-check handling.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type VersionedModel = Model<any>;

const DUPLICATE_KEY = 11000;

/**
 * The dated plan of a transaction: milestones, monitoring dates and each
 * position's repayment instalments (README sec. 2). Nothing here records that
 * something happened: a milestone is met only by a published report (R37) and
 * an instalment is paid only by repayments (R19), both calculated later.
 * Archived, never deleted; every change is in the activity history (R42).
 */
@Injectable()
export class SchedulesService {
  constructor(
    @InjectModel(Milestone.name) private readonly milestones: Model<MilestoneDocument>,
    @InjectModel(MonitoringDate.name) private readonly monitoringDates: Model<MonitoringDateDocument>,
    @InjectModel(Instalment.name) private readonly instalments: Model<InstalmentDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Position.name) private readonly positions: Model<PositionDocument>,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
    private readonly reader: ScheduleReader,
    private readonly alerts: AlertsService,
  ) {}

  // ---- milestones --------------------------------------------------------

  async addMilestone(actor: AuthenticatedUser, transactionId: string, dto: CreateMilestoneDto): Promise<MilestoneView> {
    const transaction = await this.openTransaction(transactionId);
    const dueDate = this.dateOnOrAfterStart(transaction, 'dueDate', dto.dueDate);
    const id = new Types.ObjectId();
    try {
      await this.database.runTransaction(async (session) => {
        await this.milestones.create(
          [{ _id: id, _transactionId: transaction._id, name: dto.name, kind: dto.kind, dueDate }],
          { session },
        );
        await this.record(actor, ActivityAction.MilestoneAdded, transaction._id, session);
      });
    } catch (error) {
      throw this.translateMilestoneDuplicate(error, dto.kind);
    }
    await this.alerts.reevaluate(transaction._id);
    return this.reader.milestoneView((await this.milestones.findById(id).lean<MilestoneLean>())!);
  }

  async updateMilestone(
    actor: AuthenticatedUser,
    transactionId: string,
    milestoneId: string,
    dto: UpdateMilestoneDto,
  ): Promise<MilestoneView> {
    const transaction = await this.openTransaction(transactionId);
    const milestone = await this.liveMilestone(transaction, milestoneId);
    const set: UpdateQuery<MilestoneDocument>['$set'] = {};
    if (dto.name !== undefined) set.name = dto.name;
    if (dto.dueDate !== undefined) set.dueDate = this.dateOnOrAfterStart(transaction, 'dueDate', dto.dueDate);
    if (Object.keys(set).length === 0) throw invalidInput('Change at least one field.');
    await this.database.runTransaction(async (session) => {
      await this.change(this.milestones, milestone._id, dto.version, { $set: set }, session);
      await this.record(actor, ActivityAction.MilestoneUpdated, transaction._id, session);
    });
    await this.alerts.reevaluate(transaction._id);
    return this.reader.milestoneView((await this.milestones.findById(milestone._id).lean<MilestoneLean>())!);
  }

  async archiveMilestone(actor: AuthenticatedUser, transactionId: string, milestoneId: string, version: number): Promise<void> {
    const transaction = await this.openTransaction(transactionId);
    const milestone = await this.liveMilestone(transaction, milestoneId);
    await this.archive(this.milestones, milestone._id, version, ActivityAction.MilestoneArchived, actor, transaction._id);
    await this.alerts.reevaluate(transaction._id);
  }

  // ---- monitoring dates --------------------------------------------------

  async addMonitoringDate(
    actor: AuthenticatedUser,
    transactionId: string,
    dto: CreateMonitoringDateDto,
  ): Promise<MonitoringDateView> {
    const transaction = await this.openTransaction(transactionId);
    const scheduledDate = this.dateOnOrAfterStart(transaction, 'scheduledDate', dto.scheduledDate);
    const id = new Types.ObjectId();
    await this.database.runTransaction(async (session) => {
      await this.monitoringDates.create([{ _id: id, _transactionId: transaction._id, scheduledDate }], { session });
      await this.record(actor, ActivityAction.MonitoringDateAdded, transaction._id, session);
    });
    await this.alerts.reevaluate(transaction._id);
    return this.reader.monitoringDateView((await this.monitoringDates.findById(id).lean<MonitoringDateLean>())!);
  }

  async updateMonitoringDate(
    actor: AuthenticatedUser,
    transactionId: string,
    dateId: string,
    dto: UpdateMonitoringDateDto,
  ): Promise<MonitoringDateView> {
    const transaction = await this.openTransaction(transactionId);
    const date = await this.liveMonitoringDate(transaction, dateId);
    const scheduledDate = this.dateOnOrAfterStart(transaction, 'scheduledDate', dto.scheduledDate);
    await this.database.runTransaction(async (session) => {
      await this.change(this.monitoringDates, date._id, dto.version, { $set: { scheduledDate } }, session);
      await this.record(actor, ActivityAction.MonitoringDateUpdated, transaction._id, session);
    });
    await this.alerts.reevaluate(transaction._id);
    return this.reader.monitoringDateView((await this.monitoringDates.findById(date._id).lean<MonitoringDateLean>())!);
  }

  async archiveMonitoringDate(actor: AuthenticatedUser, transactionId: string, dateId: string, version: number): Promise<void> {
    const transaction = await this.openTransaction(transactionId);
    const date = await this.liveMonitoringDate(transaction, dateId);
    await this.archive(this.monitoringDates, date._id, version, ActivityAction.MonitoringDateArchived, actor, transaction._id);
    await this.alerts.reevaluate(transaction._id);
  }

  // ---- repayment instalments --------------------------------------------

  /** R23: an amount one position is due back on a date. Together they never exceed the position's capital. */
  async addInstalment(
    actor: AuthenticatedUser,
    transactionId: string,
    positionId: string,
    dto: CreateInstalmentDto,
  ): Promise<InstalmentView> {
    const transaction = await this.openTransaction(transactionId);
    const position = await this.livePosition(transaction, positionId);
    const dueDate = this.dateOnOrAfterStart(transaction, 'dueDate', dto.dueDate);
    const amount = readPositiveMoney('amountInput', dto.amountInput);
    const id = new Types.ObjectId();
    await this.database.runTransaction(async (session) => {
      await this.assertWithinCapital(position._id, amount.amount, null, session);
      await this.instalments.create(
        [
          {
            _id: id,
            _transactionId: transaction._id,
            _positionId: position._id,
            dueDate,
            amount: amount.amount,
            currency: amount.currency,
          },
        ],
        { session },
      );
      await this.record(actor, ActivityAction.InstalmentAdded, transaction._id, session, position._investorOrganizationId);
    });
    await this.alerts.reevaluate(transaction._id);
    return this.reader.instalmentView(position._id, id);
  }

  async updateInstalment(
    actor: AuthenticatedUser,
    transactionId: string,
    positionId: string,
    instalmentId: string,
    dto: UpdateInstalmentDto,
  ): Promise<InstalmentView> {
    const transaction = await this.openTransaction(transactionId);
    const position = await this.livePosition(transaction, positionId);
    const instalment = await this.liveInstalment(position, instalmentId);
    const set: UpdateQuery<InstalmentDocument>['$set'] = {};
    if (dto.dueDate !== undefined) set.dueDate = this.dateOnOrAfterStart(transaction, 'dueDate', dto.dueDate);
    const amount = dto.amountInput === undefined ? null : readPositiveMoney('amountInput', dto.amountInput);
    if (amount) set.amount = amount.amount;
    if (Object.keys(set).length === 0) throw invalidInput('Change at least one field.');
    await this.database.runTransaction(async (session) => {
      if (amount) await this.assertWithinCapital(position._id, amount.amount, instalment._id, session);
      await this.change(this.instalments, instalment._id, dto.version, { $set: set }, session);
      await this.record(actor, ActivityAction.InstalmentUpdated, transaction._id, session, position._investorOrganizationId);
    });
    await this.alerts.reevaluate(transaction._id);
    return this.reader.instalmentView(position._id, instalment._id);
  }

  async archiveInstalment(
    actor: AuthenticatedUser,
    transactionId: string,
    positionId: string,
    instalmentId: string,
    version: number,
  ): Promise<void> {
    const transaction = await this.openTransaction(transactionId);
    const position = await this.livePosition(transaction, positionId);
    const instalment = await this.liveInstalment(position, instalmentId);
    await this.archive(
      this.instalments,
      instalment._id,
      version,
      ActivityAction.InstalmentArchived,
      actor,
      transaction._id,
      position._investorOrganizationId,
    );
    await this.alerts.reevaluate(transaction._id);
  }

  // ---- helpers -----------------------------------------------------------

  private async scheduledAmount(positionId: Types.ObjectId, except: Types.ObjectId | null, session: ClientSession): Promise<number> {
    const live = await this.instalments
      .find({ _positionId: positionId, archivedDateTime: null, ...(except ? { _id: { $ne: except } } : {}) })
      .session(session)
      .select('amount currency')
      .lean();
    if (live.length === 0) return 0;
    return sumMoney(
      live.map((item) => money(item.amount, item.currency)),
      live[0]!.currency,
    ).amount;
  }

  /**
   * The instalments of a position add up to at most its capital. Two requests
   * at once must not both fit: writing to the position inside the transaction
   * makes the database refuse one of them and retry it, so it re-reads the sum.
   */
  private async assertWithinCapital(
    positionId: Types.ObjectId,
    amount: number,
    except: Types.ObjectId | null,
    session: ClientSession,
  ): Promise<void> {
    const position = await this.positions.findOneAndUpdate(
      { _id: positionId, archivedDateTime: null },
      { $set: { updatedAt: this.clock.now() } },
      { session, returnDocument: 'after' },
    );
    if (!position) throw staleRecord();
    const scheduled = await this.scheduledAmount(positionId, except, session);
    const total = sumMoney([money(scheduled, position.currency), money(amount, position.currency)], position.currency);
    if (compareMoney(total, money(position.capitalAmount, position.currency)) > 0) {
      throw invalidState("The instalments cannot add up to more than the investor's capital in this transaction.");
    }
  }

  private dateOnOrAfterStart(transaction: TransactionLean, field: string, value: string): Date {
    const date = new Date(value);
    if (date.getTime() < transaction.startDate.getTime()) {
      throw invalidInput(`${field} cannot be earlier than the transaction's start date.`);
    }
    return date;
  }

  private async openTransaction(id: string): Promise<TransactionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions.findById(id).lean<TransactionLean>();
    if (!transaction) throw notFound();
    assertOpen(transaction);
    return transaction;
  }

  private async livePosition(transaction: TransactionLean, id: string): Promise<PositionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const position = await this.positions
      .findOne({ _id: id, _transactionId: transaction._id, archivedDateTime: null })
      .lean<PositionLean>();
    if (!position) throw notFound();
    return position;
  }

  private async liveInstalment(position: PositionLean, id: string): Promise<InstalmentLean> {
    if (!isValidObjectId(id)) throw notFound();
    const instalment = await this.instalments
      .findOne({ _id: id, _positionId: position._id, archivedDateTime: null })
      .lean<InstalmentLean>();
    if (!instalment) throw notFound();
    return instalment;
  }

  private async liveMilestone(transaction: TransactionLean, id: string): Promise<MilestoneLean> {
    if (!isValidObjectId(id)) throw notFound();
    const milestone = await this.milestones
      .findOne({ _id: id, _transactionId: transaction._id, archivedDateTime: null })
      .lean<MilestoneLean>();
    if (!milestone) throw notFound();
    return milestone;
  }

  private async liveMonitoringDate(transaction: TransactionLean, id: string): Promise<MonitoringDateLean> {
    if (!isValidObjectId(id)) throw notFound();
    const date = await this.monitoringDates
      .findOne({ _id: id, _transactionId: transaction._id, archivedDateTime: null })
      .lean<MonitoringDateLean>();
    if (!date) throw notFound();
    return date;
  }

  /** Applies a change only if the record is still at the version the screen read. */
  private async change(
    model: VersionedModel,
    id: Types.ObjectId,
    version: number,
    update: UpdateQuery<unknown>,
    session: ClientSession,
  ): Promise<void> {
    const changed = await model.findOneAndUpdate(
      { _id: id, __v: version, archivedDateTime: null } as never,
      { ...update, $inc: { __v: 1 } } as never,
      { session, returnDocument: 'after' },
    );
    if (!changed) throw staleRecord();
  }

  private async archive(
    model: VersionedModel,
    id: Types.ObjectId,
    version: number,
    action: ActivityAction,
    actor: AuthenticatedUser,
    transactionId: Types.ObjectId,
    targetOrganizationId?: Types.ObjectId,
  ): Promise<void> {
    await this.database.runTransaction(async (session) => {
      await this.change(model, id, version, { $set: { archivedDateTime: this.clock.now() } }, session);
      await this.record(actor, action, transactionId, session, targetOrganizationId);
    });
  }

  private translateMilestoneDuplicate(error: unknown, kind: MilestoneKind): unknown {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY) return error;
    return invalidState(
      kind === MilestoneKind.Procurement
        ? 'This transaction already has a procurement milestone.'
        : 'This transaction already has a sale milestone.',
    );
  }

  private record(
    actor: AuthenticatedUser,
    action: ActivityAction,
    transactionId: Types.ObjectId,
    session: ClientSession,
    targetOrganizationId?: Types.ObjectId,
  ): Promise<void> {
    return this.activity.record(
      {
        _userId: new Types.ObjectId(actor._userId),
        _organizationId: new Types.ObjectId(actor.access._organizationId),
        action,
        _targetTransactionId: transactionId,
        ...(targetOrganizationId ? { _targetOrganizationId: targetOrganizationId } : {}),
      },
      session,
    );
  }
}
