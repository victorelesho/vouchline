import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../database/transaction.service.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import { RepaymentEntryType } from '../../entities/domains/repayments/repayment-entry-type.enum.js';
import {
  RepaymentEntry,
  type RepaymentEntryDocument,
} from '../../entities/domains/repayments/repayment-entry.schema.js';
import { Position, type PositionDocument } from '../../entities/domains/transactions/position.schema.js';
import { TransactionStatus } from '../../entities/domains/transactions/transaction-status.enum.js';
import {
  Transaction,
  type TransactionDocument,
} from '../../entities/domains/transactions/transaction.schema.js';
import { compareMoney, money, subtractMoney } from '../../money/money.js';
import { ClockService } from '../../time/clock.service.js';
import { AlertsService } from './alerts/alerts.service.js';
import { ActivityService } from '../activity/activity.service.js';
import { invalidInput, invalidState, notFound, staleRecord } from '../domain-errors.js';
import type { RecordRepaymentDto, ReverseRepaymentDto } from './dto/repayment.dto.js';
import { readPositiveMoney } from './money-input.js';
import { RepaymentReader } from './repayment-reader.service.js';
import {
  toRepaymentEntryViews,
  type RepaymentEntryLean,
  type RepaymentEntryView,
} from './repayment-views.js';
import { ScheduleReader } from './schedule-reader.service.js';
import type { PositionLean, TransactionDetailView, TransactionLean } from './transaction-views.js';
import { TransactionsService } from './transactions.service.js';

const DUPLICATE_KEY = 11000;

/**
 * Repayments, their reversals, and closing a transaction (README sec. 2,
 * R16 to R19, R36). The ledger is append-only: a wrong repayment is cancelled
 * by a reversal with a reason, never edited or deleted (R18). Every entry is
 * recorded in the activity history (R42).
 *
 * Every write also touches the position document inside its database
 * transaction. Two requests on the same position therefore cannot both pass
 * their checks: the database refuses one and retries it against fresh totals
 * (CLAUDE.md sec. 5.2).
 */
@Injectable()
export class RepaymentsService {
  constructor(
    @InjectModel(RepaymentEntry.name) private readonly entries: Model<RepaymentEntryDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Position.name) private readonly positions: Model<PositionDocument>,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
    private readonly schedules: ScheduleReader,
    private readonly ledger: RepaymentReader,
    private readonly transactionsService: TransactionsService,
    private readonly alerts: AlertsService,
  ) {}

  /** R17: above zero and no more than what is outstanding on the position. */
  async record(
    actor: AuthenticatedUser,
    transactionId: string,
    positionId: string,
    dto: RecordRepaymentDto,
  ): Promise<RepaymentEntryView> {
    const transaction = await this.findTransaction(transactionId);
    if (transaction.archivedDateTime) throw invalidState('This transaction is archived.');
    if (transaction.status === TransactionStatus.Closed) throw invalidState('A closed transaction is read-only.');
    const position = await this.livePosition(transaction, positionId);
    const amount = readPositiveMoney('amountInput', dto.amountInput);
    const repaymentDate = new Date(dto.repaymentDate);
    if (repaymentDate.getTime() < transaction.startDate.getTime()) {
      throw invalidInput("repaymentDate cannot be earlier than the transaction's start date.");
    }
    if (repaymentDate.getTime() > this.schedules.today().getTime()) {
      throw invalidInput('repaymentDate cannot be in the future.');
    }
    const id = new Types.ObjectId();

    await this.database.runTransaction(async (session) => {
      await this.touchPosition(position._id, session);
      const repaid = (await this.ledger.repaidByPosition([position._id], session)).get(position._id.toHexString()) ?? 0;
      const outstanding = subtractMoney(
        money(position.capitalAmount, position.currency),
        money(repaid, position.currency),
      );
      if (compareMoney(amount, outstanding) > 0) {
        throw invalidState('A repayment cannot be more than the outstanding amount.');
      }
      await this.entries.create(
        [
          {
            _id: id,
            _transactionId: transaction._id,
            _positionId: position._id,
            type: RepaymentEntryType.Repayment,
            amount: amount.amount,
            currency: amount.currency,
            repaymentDate,
          },
        ],
        { session },
      );
      await this.record_(actor, ActivityAction.RepaymentRecorded, transaction._id, session, position._investorOrganizationId);
    });
    await this.alerts.reevaluate(transaction._id);
    return this.viewOf(id);
  }

  /**
   * R18: cancels one repayment, once, with a reason. On a closed transaction it
   * also reopens it (R36), in the same database transaction.
   */
  async reverse(
    actor: AuthenticatedUser,
    transactionId: string,
    positionId: string,
    repaymentId: string,
    dto: ReverseRepaymentDto,
  ): Promise<RepaymentEntryView> {
    const transaction = await this.findTransaction(transactionId);
    if (transaction.archivedDateTime) throw invalidState('This transaction is archived.');
    const position = await this.livePosition(transaction, positionId);
    if (!isValidObjectId(repaymentId)) throw notFound();
    const repayment = await this.entries
      .findOne({ _id: repaymentId, _positionId: position._id, type: RepaymentEntryType.Repayment })
      .lean<RepaymentEntryLean>();
    if (!repayment) throw notFound();
    const id = new Types.ObjectId();

    try {
      await this.database.runTransaction(async (session) => {
        await this.touchPosition(position._id, session);
        await this.entries.create(
          [
            {
              _id: id,
              _transactionId: transaction._id,
              _positionId: position._id,
              type: RepaymentEntryType.Reversal,
              amount: repayment.amount,
              currency: repayment.currency,
              repaymentDate: this.schedules.today(),
              _reversesRepaymentId: repayment._id,
              reason: dto.reason,
            },
          ],
          { session },
        );
        await this.record_(actor, ActivityAction.RepaymentReversed, transaction._id, session, position._investorOrganizationId);
        // Read the status inside the database transaction: a close that commits at the same moment is seen here.
        const current = await this.transactions.findById(transaction._id).session(session).lean<TransactionLean>();
        if (current?.status === TransactionStatus.Closed) {
          const reopened = await this.transactions.findOneAndUpdate(
            { _id: transaction._id, status: TransactionStatus.Closed, archivedDateTime: null },
            { $set: { status: TransactionStatus.Active }, $inc: { __v: 1 } },
            { session, returnDocument: 'after' },
          );
          if (!reopened) throw staleRecord();
          await this.record_(actor, ActivityAction.TransactionReopened, transaction._id, session);
        }
      });
    } catch (error) {
      if ((error as { code?: number })?.code === DUPLICATE_KEY) throw invalidState('This repayment has already been reversed.');
      throw error;
    }
    await this.alerts.reevaluate(transaction._id);
    return this.viewOf(id);
  }

  /**
   * R36: only when there is at least one live position and every one is fully
   * repaid. Open alerts will also block closing once alerts exist (a later step).
   */
  async close(actor: AuthenticatedUser, transactionId: string, version: number): Promise<TransactionDetailView> {
    const transaction = await this.findTransaction(transactionId);
    if (transaction.archivedDateTime) throw invalidState('This transaction is archived.');
    if (transaction.status === TransactionStatus.Closed) throw invalidState('This transaction is already closed.');

    await this.database.runTransaction(async (session) => {
      const closed = await this.transactions.findOneAndUpdate(
        { _id: transaction._id, __v: version, archivedDateTime: null, status: TransactionStatus.Active },
        { $set: { status: TransactionStatus.Closed }, $inc: { __v: 1 } },
        { session, returnDocument: 'after' },
      );
      if (!closed) throw staleRecord();
      // Touching the positions makes a repayment or reversal that is running at the same moment conflict with this.
      await this.positions.updateMany(
        { _transactionId: transaction._id, archivedDateTime: null },
        { $set: { updatedAt: this.clock.now() } },
        { session },
      );
      const live = await this.positions
        .find({ _transactionId: transaction._id, archivedDateTime: null })
        .session(session)
        .lean<PositionLean[]>();
      const repaid = await this.ledger.repaidByPosition(live.map((position) => position._id), session);
      const settled = live.length > 0 && live.every((position) => (repaid.get(position._id.toHexString()) ?? 0) === position.capitalAmount);
      if (!settled) throw invalidState('Every investor position must be fully repaid before the transaction can be closed.');
      // R36: and no alert may be open.
      if (await this.alerts.hasOpenAlert(transaction._id, session)) throw invalidState('Resolve every open alert before closing the transaction.');
      await this.record_(actor, ActivityAction.TransactionClosed, transaction._id, session);
    });
    return this.transactionsService.get(transactionId);
  }

  // ---- helpers -----------------------------------------------------------

  private async touchPosition(positionId: Types.ObjectId, session: ClientSession): Promise<void> {
    const touched = await this.positions.findOneAndUpdate(
      { _id: positionId, archivedDateTime: null },
      { $set: { updatedAt: this.clock.now() } },
      { session, returnDocument: 'after' },
    );
    if (!touched) throw staleRecord();
  }

  private async findTransaction(id: string): Promise<TransactionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions.findById(id).lean<TransactionLean>();
    if (!transaction) throw notFound();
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

  private async viewOf(id: Types.ObjectId): Promise<RepaymentEntryView> {
    const entry = (await this.entries.findById(id).lean<RepaymentEntryLean>())!;
    return toRepaymentEntryViews([entry])[0]!;
  }

  private record_(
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
