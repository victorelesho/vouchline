import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../../database/transaction.service.js';
import { ActivityAction } from '../../../entities/domains/activity/activity-action.enum.js';
import { RecommendationStatus } from '../../../entities/domains/alerts/alert-risk-type.enum.js';
import { Recommendation, type RecommendationDocument } from '../../../entities/domains/alerts/recommendation.schema.js';
import type { ReportActor } from '../../../entities/domains/reports/monitoring-report.schema.js';
import { Transaction, type TransactionDocument } from '../../../entities/domains/transactions/transaction.schema.js';
import { ClockService } from '../../../time/clock.service.js';
import { ActivityService } from '../../activity/activity.service.js';
import { invalidState, notFound, staleRecord } from '../../domain-errors.js';
import { assertOpen } from '../transaction-state.js';
import type { TransactionLean } from '../transaction-views.js';
import type { CreateRecommendationDto, UpdateRecommendationDto } from './dto/alert.dto.js';
import { toRecommendationView, type RecommendationLean, type RecommendationView } from './alert-views.js';

const MAX_SHOWN = 200;

/**
 * Recommendations and mitigation actions (README R27, R35). Vouchline writes them; the investee and the
 * investors in the transaction read them. They are `OPEN` or `DONE` and are archived, never deleted.
 * Writing one is `monitoring.record`; marking one done or reopening it is `alert.resolve`.
 */
@Injectable()
export class RecommendationsService {
  constructor(
    @InjectModel(Recommendation.name) private readonly items: Model<RecommendationDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
  ) {}

  async list(transactionId: Types.ObjectId): Promise<RecommendationView[]> {
    const found = await this.items
      .find({ _transactionId: transactionId, archivedDateTime: null })
      .sort({ status: -1, _id: -1 })
      .limit(MAX_SHOWN)
      .lean<RecommendationLean[]>();
    return found.map(toRecommendationView);
  }

  async create(actor: AuthenticatedUser, transactionId: string, dto: CreateRecommendationDto): Promise<RecommendationView> {
    const transaction = await this.openTransaction(transactionId);
    let created!: RecommendationLean;
    await this.database.runTransaction(async (session) => {
      const [document] = await this.items.create(
        [{ _transactionId: transaction._id, text: dto.text.trim(), dueDate: dto.dueDate ? new Date(dto.dueDate) : null, status: RecommendationStatus.Open, createdBy: this.actorOf(actor) }],
        { session },
      );
      created = document!.toObject() as unknown as RecommendationLean;
      await this.record(actor, ActivityAction.RecommendationCreated, transaction._id, session);
    });
    return toRecommendationView(created);
  }

  async update(actor: AuthenticatedUser, transactionId: string, id: string, dto: UpdateRecommendationDto): Promise<RecommendationView> {
    const set: Record<string, unknown> = {};
    if (dto.text !== undefined) set.text = dto.text.trim();
    if (dto.dueDate !== undefined) set.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    return this.change(actor, transactionId, id, dto.version, ActivityAction.RecommendationUpdated, { $set: set }, RecommendationStatus.Open);
  }

  async markDone(actor: AuthenticatedUser, transactionId: string, id: string, version: number): Promise<RecommendationView> {
    return this.change(actor, transactionId, id, version, ActivityAction.RecommendationDone, { $set: { status: RecommendationStatus.Done, doneBy: this.actorOf(actor) } }, RecommendationStatus.Open);
  }

  async reopen(actor: AuthenticatedUser, transactionId: string, id: string, version: number): Promise<RecommendationView> {
    return this.change(actor, transactionId, id, version, ActivityAction.RecommendationReopened, { $set: { status: RecommendationStatus.Open, doneBy: null } }, RecommendationStatus.Done);
  }

  async archive(actor: AuthenticatedUser, transactionId: string, id: string, version: number): Promise<void> {
    await this.change(actor, transactionId, id, version, ActivityAction.RecommendationArchived, { $set: { archivedDateTime: this.clock.now() } });
  }

  // ---- helpers -----------------------------------------------------------

  /** One conditional update (the version and, where it matters, the status), with its history record in the same transaction. */
  private async change(
    actor: AuthenticatedUser,
    transactionId: string,
    id: string,
    version: number,
    action: ActivityAction,
    update: { $set: Record<string, unknown> },
    requiredStatus?: RecommendationStatus,
  ): Promise<RecommendationView> {
    const transaction = await this.openTransaction(transactionId);
    if (!isValidObjectId(id)) throw notFound();
    const current = await this.items.findOne({ _id: id, _transactionId: transaction._id, archivedDateTime: null }).lean<RecommendationLean>();
    if (!current) throw notFound();
    if (requiredStatus && current.status !== requiredStatus) {
      throw invalidState(requiredStatus === RecommendationStatus.Open ? 'A recommendation that is done cannot be changed. Reopen it first.' : 'This recommendation is not marked done.');
    }
    let changed: RecommendationLean | null = null;
    await this.database.runTransaction(async (session) => {
      changed = await this.items
        .findOneAndUpdate(
          { _id: current._id, __v: version, archivedDateTime: null, ...(requiredStatus ? { status: requiredStatus } : {}) },
          { ...update, $inc: { __v: 1 } },
          { session, returnDocument: 'after' },
        )
        .lean<RecommendationLean>();
      if (!changed) throw staleRecord();
      await this.record(actor, action, transaction._id, session);
    });
    return toRecommendationView(changed!);
  }

  /** Recommendations are written only on a transaction that is still open (R36). */
  private async openTransaction(id: string): Promise<TransactionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions.findById(id).lean<TransactionLean>();
    if (!transaction) throw notFound();
    assertOpen(transaction);
    return transaction;
  }

  private actorOf(actor: AuthenticatedUser): ReportActor {
    return {
      _userId: new Types.ObjectId(actor._userId),
      firstName: actor.access.firstName,
      ...(actor.access.middleName ? { middleName: actor.access.middleName } : {}),
      lastName: actor.access.lastName,
      occurredDateTime: this.clock.now(),
    };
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
