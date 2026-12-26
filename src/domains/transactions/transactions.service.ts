import { MarketViewService } from './market-view.service.js';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model, type QueryFilter, type UpdateQuery } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../database/transaction.service.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import { OrganizationStatus } from '../../entities/domains/organizations/organization-status.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../../entities/domains/organizations/organization.schema.js';
import { Position, type PositionDocument } from '../../entities/domains/transactions/position.schema.js';
import { TransactionStatus } from '../../entities/domains/transactions/transaction-status.enum.js';
import {
  Transaction,
  type TransactionDocument,
} from '../../entities/domains/transactions/transaction.schema.js';
import { paginateBySkip, readSkipLimit, type SkipLimitPage } from '../../pagination/skip-limit.js';
import { readSort, searchFilter } from '../../pagination/search-sort.js';
import { SEARCH_FIELDS, TRANSACTION_SORTS } from './transaction-list.js';
import { ClockService } from '../../time/clock.service.js';
import { AlertsService } from './alerts/alerts.service.js';
import { ActivityService } from '../activity/activity.service.js';
import { invalidInput, invalidState, notFound, staleRecord, translateDuplicate } from '../domain-errors.js';
import { RepaymentReader } from './repayment-reader.service.js';
import { ScheduleReader } from './schedule-reader.service.js';
import { assertOpen } from './transaction-state.js';
import { sumExposure, type Exposure } from './exposure.js';
import { readPositiveMoney, readPositiveVolume, TRANSACTION_CURRENCY } from './money-input.js';
import {
  amountsOf,
  toPositionDetailView,
  toPositionView,
  toTransactionView,
  type PositionLean,
  type PositionView,
  type TransactionDetailView,
  type TransactionLean,
  type TransactionView,
} from './transaction-views.js';
import type {
  CreatePositionDto,
  CreateTransactionDto,
  TransactionListQueryDto,
  UpdatePositionDto,
  UpdateTransactionDto,
} from './dto/transaction.dto.js';

/** Enough for a drop-down; a larger list would need a search box. */
const ORGANIZATION_OPTION_LIMIT = 200;

export interface OrganizationOption {
  _id: string;
  name: string;
}

export interface InvestorExposureView {
  _investorOrganizationId: string;
  investorName: string;
  /** Live positions in live transactions. */
  positionCount: number;
  totals: Exposure;
}

/**
 * Transactions and the investor positions in them (README sec. 2, R15, R16).
 * Vouchline staff read and write across organizations: the README allows it,
 * and every change is recorded in the activity history (R42).
 *
 * Nothing is deleted; archiving hides a record and keeps its history. Totals
 * are always calculated from positions (R19). A change carries the `version`
 * the screen last read, so two people editing at once cannot overwrite each
 * other silently (CLAUDE.md sec. 5.2).
 */
@Injectable()
export class TransactionsService {
  constructor(
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Position.name) private readonly positions: Model<PositionDocument>,
    @InjectModel(Organization.name) private readonly organizations: Model<OrganizationDocument>,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
    private readonly schedules: ScheduleReader,
    private readonly repayments: RepaymentReader,
    private readonly alerts: AlertsService,
    private readonly market: MarketViewService,
  ) {}

  // ---- transactions ------------------------------------------------------

  async create(actor: AuthenticatedUser, dto: CreateTransactionDto): Promise<TransactionDetailView> {
    const investee = await this.activeOrganization(dto._investeeOrganizationId, OrganizationDomain.Investee);
    const expectedVolume = readPositiveVolume('expectedVolumeInput', dto.expectedVolumeInput, dto.expectedVolumeUnit);
    const procurementPrice = readPositiveMoney('procurementPriceInput', dto.procurementPriceInput);
    const projectedSellingPrice = readPositiveMoney('projectedSellingPriceInput', dto.projectedSellingPriceInput);
    const transactionId = new Types.ObjectId();

    await this.database.runTransaction(async (session) => {
      await this.transactions.create(
        [
          {
            _id: transactionId,
            _investeeOrganizationId: investee._id,
            investeeName: investee.name,
            activity: dto.activity,
            commodity: dto.commodity,
            startDate: new Date(dto.startDate),
            expectedVolumeQuantity: expectedVolume.quantity,
            volumeUnit: expectedVolume.unit,
            procurementPriceAmount: procurementPrice.amount,
            projectedSellingPriceAmount: projectedSellingPrice.amount,
            currency: TRANSACTION_CURRENCY,
            ...(dto.shortfallThresholdBasisPoints === undefined
              ? {}
              : { shortfallThresholdBasisPoints: dto.shortfallThresholdBasisPoints }),
          },
        ],
        { session },
      );
      await this.record(actor, ActivityAction.TransactionCreated, transactionId, session, investee._id);
    });
    return this.get(transactionId.toHexString());
  }

  async list(query: TransactionListQueryDto): Promise<SkipLimitPage<TransactionView>> {
    const { skip, limit } = readSkipLimit(query);
    const filter: QueryFilter<TransactionDocument> = {
      archivedDateTime: query.archived === 'true' ? { $ne: null } : null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.commodity ? { commodity: query.commodity } : {}),
      ...searchFilter<TransactionDocument>(SEARCH_FIELDS, query.search),
      ...(query._investeeOrganizationId
        ? { _investeeOrganizationId: new Types.ObjectId(query._investeeOrganizationId) }
        : {}),
    };
    if (query._investorOrganizationId) {
      const held = await this.positions.distinct('_transactionId', {
        _investorOrganizationId: new Types.ObjectId(query._investorOrganizationId),
        archivedDateTime: null,
      });
      filter._id = { $in: held };
    }
    const page = await paginateBySkip<TransactionDocument, TransactionLean>(this.transactions, {
      filter,
      sort: readSort(query, TRANSACTION_SORTS, { startDate: -1 }),
      skip,
      limit,
    });
    // One query for the positions of the whole page, not one per transaction.
    const positions = await this.positions
      .find({ _transactionId: { $in: page.items.map((item) => item._id) }, archivedDateTime: null })
      .lean<PositionLean[]>();
    const byTransaction = groupBy(positions, (position) => position._transactionId.toHexString());
    const repaid = await this.repayments.repaidByPosition(positions.map((position) => position._id));
    return {
      ...page,
      items: page.items.map((item) =>
        toTransactionView(item, byTransaction.get(item._id.toHexString()) ?? [], repaid),
      ),
    };
  }

  async get(id: string): Promise<TransactionDetailView> {
    const transaction = await this.findTransaction(id);
    const positions = await this.positions
      .find({ _transactionId: transaction._id, archivedDateTime: null })
      .sort({ _id: 1 })
      .lean<PositionLean[]>();
    const ids = positions.map((position) => position._id);
    const [plan, repaid, ledger] = await Promise.all([
      this.schedules.forTransaction(transaction._id, transaction.expectedVolumeQuantity),
      this.repayments.repaidByPosition(ids),
      this.repayments.ledgerOf(ids),
    ]);
    const instalments = await this.schedules.instalmentsOf(ids, repaid);
    return {
      ...toTransactionView(transaction, positions, repaid),
      ...plan,
      market: await this.market.forTransaction(transaction),
      positions: positions.map((position) => toPositionDetailView(position, repaid, instalments, ledger)),
    };
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateTransactionDto): Promise<TransactionDetailView> {
    const transaction = await this.findTransaction(id);
    const set: UpdateQuery<TransactionDocument>['$set'] = {};
    if (dto.activity !== undefined) set.activity = dto.activity;
    if (dto.commodity !== undefined) set.commodity = dto.commodity;
    if (dto.startDate !== undefined) set.startDate = new Date(dto.startDate);
    if (dto.expectedVolumeInput !== undefined && dto.expectedVolumeUnit !== undefined) {
      const volume = readPositiveVolume('expectedVolumeInput', dto.expectedVolumeInput, dto.expectedVolumeUnit);
      set.expectedVolumeQuantity = volume.quantity;
    }
    if (dto.procurementPriceInput !== undefined) {
      set.procurementPriceAmount = readPositiveMoney('procurementPriceInput', dto.procurementPriceInput).amount;
    }
    if (dto.projectedSellingPriceInput !== undefined) {
      set.projectedSellingPriceAmount = readPositiveMoney(
        'projectedSellingPriceInput',
        dto.projectedSellingPriceInput,
      ).amount;
    }
    if (dto.shortfallThresholdBasisPoints !== undefined) {
      set.shortfallThresholdBasisPoints = dto.shortfallThresholdBasisPoints;
    }
    assertOpen(transaction);
    if (Object.keys(set).length === 0) throw invalidInput('Change at least one field.');
    if (dto.startDate !== undefined) {
      const earliest = await this.schedules.earliestDate(transaction._id);
      if (earliest && new Date(dto.startDate).getTime() > earliest.getTime()) {
        throw invalidState('The start date cannot be later than a date already on the schedule.');
      }
    }

    await this.database.runTransaction(async (session) => {
      await this.changeTransaction(transaction._id, dto.version, { $set: set }, session);
      await this.record(actor, ActivityAction.TransactionUpdated, transaction._id, session);
    });
    await this.alerts.reevaluate(transaction._id);
    return this.get(id);
  }

  /** Hides the transaction and its positions; nothing is deleted (README sec. 7). */
  async archive(actor: AuthenticatedUser, id: string, version: number): Promise<void> {
    const transaction = await this.findTransaction(id);
    if (transaction.archivedDateTime) throw invalidState('This transaction is already archived.');
    const now = this.clock.now();
    await this.database.runTransaction(async (session) => {
      await this.changeTransaction(transaction._id, version, { $set: { archivedDateTime: now } }, session, false);
      await this.positions.updateMany(
        { _transactionId: transaction._id, archivedDateTime: null },
        { $set: { archivedDateTime: now } },
        { session },
      );
      if (await this.repayments.hasEntries({ _transactionId: transaction._id }, session)) {
        throw invalidState('A transaction with repayments cannot be archived.');
      }
      await this.record(actor, ActivityAction.TransactionArchived, transaction._id, session);
    });
  }

  // ---- positions ---------------------------------------------------------

  /** R15: an investor's capital in the transaction. One live position per investor. */
  async addPosition(actor: AuthenticatedUser, transactionId: string, dto: CreatePositionDto): Promise<PositionView> {
    const transaction = await this.findTransaction(transactionId);
    assertOpen(transaction);
    const investor = await this.activeOrganization(dto._investorOrganizationId, OrganizationDomain.Investor);
    const capital = readPositiveMoney('capitalInput', dto.capitalInput);
    const positionId = new Types.ObjectId();

    try {
      await this.database.runTransaction(async (session) => {
        await this.positions.create(
          [
            {
              _id: positionId,
              _transactionId: transaction._id,
              _investorOrganizationId: investor._id,
              investorName: investor.name,
              capitalAmount: capital.amount,
              currency: capital.currency,
            },
          ],
          { session },
        );
        await this.record(actor, ActivityAction.PositionAdded, transaction._id, session, investor._id);
      });
    } catch (error) {
      throw translateDuplicate(error);
    }
    return toPositionView((await this.positions.findById(positionId).lean<PositionLean>())!, new Map());
  }

  /** Capital can change while the transaction is open, until the first repayment entry exists (the capital is then locked). */
  async updatePosition(
    actor: AuthenticatedUser,
    transactionId: string,
    positionId: string,
    dto: UpdatePositionDto,
  ): Promise<PositionView> {
    const transaction = await this.findTransaction(transactionId);
    assertOpen(transaction);
    const position = await this.findLivePosition(transaction, positionId);
    const capital = readPositiveMoney('capitalInput', dto.capitalInput);

    await this.database.runTransaction(async (session) => {
      const changed = await this.positions.findOneAndUpdate(
        { _id: position._id, __v: dto.version, archivedDateTime: null },
        { $set: { capitalAmount: capital.amount }, $inc: { __v: 1 } },
        { session, returnDocument: 'after' },
      );
      if (!changed) throw staleRecord();
      if (await this.repayments.hasEntries({ _positionId: position._id }, session)) {
        throw invalidState('The capital cannot be changed once a repayment has been recorded.');
      }
      if ((await this.schedules.scheduledAmount(position._id, session)) > capital.amount) {
        throw invalidState('The capital cannot be lower than the repayment instalments already scheduled.');
      }
      await this.record(actor, ActivityAction.PositionUpdated, transaction._id, session, position._investorOrganizationId);
    });
    const repaid = await this.repayments.repaidByPosition([position._id]);
    return toPositionView((await this.positions.findById(position._id).lean<PositionLean>())!, repaid);
  }

  async archivePosition(actor: AuthenticatedUser, transactionId: string, positionId: string, version: number): Promise<void> {
    const transaction = await this.findTransaction(transactionId);
    assertOpen(transaction);
    const position = await this.findLivePosition(transaction, positionId);
    await this.database.runTransaction(async (session) => {
      const changed = await this.positions.findOneAndUpdate(
        { _id: position._id, __v: version, archivedDateTime: null },
        { $set: { archivedDateTime: this.clock.now() }, $inc: { __v: 1 } },
        { session, returnDocument: 'after' },
      );
      if (!changed) throw staleRecord();
      if (await this.repayments.hasEntries({ _positionId: position._id }, session)) {
        throw invalidState('A position with repayments cannot be archived. Reverse a wrong repayment instead.');
      }
      await this.record(actor, ActivityAction.PositionArchived, transaction._id, session, position._investorOrganizationId);
    });
  }

  /**
   * The active organizations of one type, for the pickers on transaction forms.
   * Staff who set up transactions are not owners, so they cannot use the owner-only organizations list.
   */
  async organizationOptions(domain: OrganizationDomain, search?: string): Promise<OrganizationOption[]> {
    const found = await this.organizations
      .find({ domain, status: OrganizationStatus.Active, ...searchFilter<OrganizationDocument>(['name'], search) })
      .sort({ name: 1, _id: 1 })
      .limit(ORGANIZATION_OPTION_LIMIT)
      .select('name')
      .lean();
    return found.map((organization) => ({ _id: organization._id.toHexString(), name: organization.name }));
  }

  // ---- exposure ----------------------------------------------------------

  /** R16: an investor's exposure is the sum across its live positions in live transactions. */
  async investorExposure(investorId: string): Promise<InvestorExposureView> {
    const investor = await this.activeOrganization(investorId, OrganizationDomain.Investor, false);
    const live = await this.transactions
      .find({ archivedDateTime: null })
      .select('_id')
      .lean();
    const positions = await this.positions
      .find({
        _investorOrganizationId: investor._id,
        _transactionId: { $in: live.map((transaction) => transaction._id) },
        archivedDateTime: null,
      })
      .lean<PositionLean[]>();
    const repaid = await this.repayments.repaidByPosition(positions.map((position) => position._id));
    return {
      _investorOrganizationId: investor._id.toHexString(),
      investorName: investor.name,
      positionCount: positions.length,
      totals: sumExposure(
        positions.map((position) => amountsOf(position, repaid)),
        TRANSACTION_CURRENCY,
      ),
    };
  }

  // ---- helpers -----------------------------------------------------------

  /**
   * Applies a change only if the record is still at the version the screen
   * read (and, for edits, still open). Otherwise someone else changed it first.
   */
  private async changeTransaction(
    id: Types.ObjectId,
    version: number,
    update: UpdateQuery<TransactionDocument>,
    session: ClientSession,
    mustBeActive = true,
  ): Promise<void> {
    const changed = await this.transactions.findOneAndUpdate(
      {
        _id: id,
        __v: version,
        archivedDateTime: null,
        ...(mustBeActive ? { status: TransactionStatus.Active } : {}),
      },
      { ...update, $inc: { __v: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!changed) throw staleRecord();
  }

  /** A transaction that does not exist, or whose id is not valid, looks the same: not found (R6). */
  private async findTransaction(id: string): Promise<TransactionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions.findById(id).lean<TransactionLean>();
    if (!transaction) throw notFound();
    return transaction;
  }

  private async findLivePosition(transaction: TransactionLean, id: string): Promise<PositionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const position = await this.positions
      .findOne({ _id: id, _transactionId: transaction._id, archivedDateTime: null })
      .lean<PositionLean>();
    if (!position) throw notFound();
    return position;
  }

  /** An organization of the wanted type that can still be used. Anything else is "not found". */
  private async activeOrganization(
    id: string,
    domain: OrganizationDomain,
    mustBeActive = true,
  ): Promise<OrganizationDocument> {
    if (!isValidObjectId(id)) throw notFound();
    const organization = await this.organizations.findById(id);
    if (!organization || organization.domain !== domain) throw notFound();
    if (mustBeActive && organization.status !== OrganizationStatus.Active) {
      throw invalidState('This organization is not active.');
    }
    return organization;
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

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}
