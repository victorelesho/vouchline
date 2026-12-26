import { MarketViewService } from './market-view.service.js';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { Agreement, type AgreementDocument } from '../../entities/domains/agreements/agreement.schema.js';
import { Position, type PositionDocument } from '../../entities/domains/transactions/position.schema.js';
import {
  Transaction,
  type TransactionDocument,
} from '../../entities/domains/transactions/transaction.schema.js';
import type { SearchSortQueryDto } from '../../pagination/page-query.dto.js';
import { paginateBySkip, readSkipLimit, type SkipLimitPage } from '../../pagination/skip-limit.js';
import { readSort, searchFilter } from '../../pagination/search-sort.js';
import { SEARCH_FIELDS, TRANSACTION_SORTS } from './transaction-list.js';
import { notFound } from '../domain-errors.js';
import { sumExposure, type Exposure } from './exposure.js';
import { TRANSACTION_CURRENCY } from './money-input.js';
import { RepaymentReader } from './repayment-reader.service.js';
import { AlertsService } from './alerts/alerts.service.js';
import { ScheduleReader } from './schedule-reader.service.js';
import type { AgreementLean } from './agreements.service.js';
import {
  amountsOf,
  toPositionDetailView,
  toTransactionView,
  type PositionLean,
  type TransactionDetailView,
  type TransactionLean,
  type TransactionView,
} from './transaction-views.js';

/** The investor's own agreement: its reference and start date. Never another investor's. */
export interface InvestorAgreementView {
  reference: string;
  startDate: Date;
}

export interface InvestorTransactionView extends TransactionView {
  agreement: InvestorAgreementView;
}

export interface InvestorTransactionDetailView extends TransactionDetailView {
  agreement: InvestorAgreementView;
}

/** Totals across everything a portal user can see, calculated here because clients do no money math (R19). */
export interface PortalSummaryView {
  transactionCount: number;
  totals: Exposure;
  /** Open alerts this organization may see across these transactions. */
  openAlertCount: number;
}

/** R3: who has access to the investee's records. Names and start dates only. */
export interface InvestorWithAccessView {
  _investorOrganizationId: string;
  investorName: string;
  startDate: Date;
}

export interface InvesteeTransactionDetailView extends TransactionDetailView {
  investorsWithAccess: InvestorWithAccessView[];
}

/**
 * What investors and investees may read (README sec. 4, R1 to R4, R6).
 *
 * The organization always comes from the signed-in user's session, never from
 * anything the client sends, and every query is scoped by it. Whatever is not
 * theirs, or does not exist, is "not found": the answer is the same (R6).
 *
 * An investor sees a transaction only while it has a live position and a live
 * agreement for it (R1, R4), and only its own position: its totals are its own
 * exposure, so another investor's capital cannot leak through a sum. An
 * investee sees all of its own transactions with every investor position (README).
 */
@Injectable()
export class PortalService {
  constructor(
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Position.name) private readonly positions: Model<PositionDocument>,
    @InjectModel(Agreement.name) private readonly agreements: Model<AgreementDocument>,
    private readonly schedules: ScheduleReader,
    private readonly repayments: RepaymentReader,
    private readonly alerts: AlertsService,
    private readonly market: MarketViewService,
  ) {}

  // ---- investor ----------------------------------------------------------

  /** R16: the investor's exposure across its own positions in the transactions it may see. */
  async investorSummary(actor: AuthenticatedUser): Promise<PortalSummaryView> {
    const investorId = new Types.ObjectId(actor.access._organizationId);
    const visible = await this.visibleToInvestor(investorId);
    const live = await this.transactions.find({ _id: { $in: visible }, archivedDateTime: null }).select('_id').lean();
    const positions = await this.positions
      .find({ _transactionId: { $in: live.map((item) => item._id) }, _investorOrganizationId: investorId, archivedDateTime: null })
      .lean<PositionLean[]>();
    const openAlertCount = await this.alerts.openCounts(live.map((item) => item._id), { kind: 'investor', investorOrganizationId: investorId });
    return this.summaryOf(live.length, positions, openAlertCount);
  }

  async investorTransactions(actor: AuthenticatedUser, query: SearchSortQueryDto): Promise<SkipLimitPage<InvestorTransactionView>> {
    const investorId = new Types.ObjectId(actor.access._organizationId);
    const { skip, limit } = readSkipLimit(query);
    const visible = await this.visibleToInvestor(investorId);
    const page = await paginateBySkip<TransactionDocument, TransactionLean>(this.transactions, {
      filter: { _id: { $in: visible }, archivedDateTime: null, ...searchFilter<TransactionDocument>(SEARCH_FIELDS, query.search) },
      sort: readSort(query, TRANSACTION_SORTS, { startDate: -1 }),
      skip,
      limit,
    });
    const ids = page.items.map((item) => item._id);
    const [positions, agreements] = await Promise.all([
      this.positions.find({ _transactionId: { $in: ids }, _investorOrganizationId: investorId, archivedDateTime: null }).lean<PositionLean[]>(),
      this.agreements.find({ _transactionId: { $in: ids }, _investorOrganizationId: investorId, archivedDateTime: null }).lean<AgreementLean[]>(),
    ]);
    const repaid = await this.repayments.repaidByPosition(positions.map((position) => position._id));
    return {
      ...page,
      items: page.items.map((item) => ({
        ...toTransactionView(item, positions.filter((position) => position._transactionId.equals(item._id)), repaid),
        agreement: ownAgreement(agreements.find((agreement) => agreement._transactionId.equals(item._id))!),
      })),
    };
  }

  async investorTransaction(actor: AuthenticatedUser, id: string): Promise<InvestorTransactionDetailView> {
    const investorId = new Types.ObjectId(actor.access._organizationId);
    if (!isValidObjectId(id)) throw notFound();
    const transactionId = new Types.ObjectId(id);
    const [transaction, position, agreement] = await Promise.all([
      this.transactions.findOne({ _id: transactionId, archivedDateTime: null }).lean<TransactionLean>(),
      this.positions.findOne({ _transactionId: transactionId, _investorOrganizationId: investorId, archivedDateTime: null }).lean<PositionLean>(),
      this.agreements.findOne({ _transactionId: transactionId, _investorOrganizationId: investorId, archivedDateTime: null }).lean<AgreementLean>(),
    ]);
    // Access needs the position and the agreement together (R1, R4); anything less is "not found" (R6).
    if (!transaction || !position || !agreement) throw notFound();
    return {
      ...(await this.detailOf(transaction, [position])),
      agreement: ownAgreement(agreement),
    };
  }

  /** The transaction's id when this investor may see it (a live position and a live agreement, R1, R4); otherwise "not found" (R6). */
  async investorTransactionId(actor: AuthenticatedUser, id: string): Promise<Types.ObjectId> {
    const investorId = new Types.ObjectId(actor.access._organizationId);
    if (!isValidObjectId(id)) throw notFound();
    const transactionId = new Types.ObjectId(id);
    const [transaction, position, agreement] = await Promise.all([
      this.transactions.exists({ _id: transactionId, archivedDateTime: null }),
      this.positions.exists({ _transactionId: transactionId, _investorOrganizationId: investorId, archivedDateTime: null }),
      this.agreements.exists({ _transactionId: transactionId, _investorOrganizationId: investorId, archivedDateTime: null }),
    ]);
    if (!transaction || !position || !agreement) throw notFound();
    return transactionId;
  }

  /** The transaction's id when it is this investee's own (R2); otherwise "not found" (R6). */
  async investeeTransactionId(actor: AuthenticatedUser, id: string): Promise<Types.ObjectId> {
    if (!isValidObjectId(id)) throw notFound();
    const found = await this.transactions.exists({
      _id: id,
      _investeeOrganizationId: new Types.ObjectId(actor.access._organizationId),
      archivedDateTime: null,
    });
    if (!found) throw notFound();
    return new Types.ObjectId(id);
  }

  /** The transactions this investor holds a live position in, under a live agreement. */
  private async visibleToInvestor(investorId: Types.ObjectId): Promise<Types.ObjectId[]> {
    const agreed = await this.agreements.distinct('_transactionId', {
      _investorOrganizationId: investorId,
      archivedDateTime: null,
    });
    return this.positions.distinct('_transactionId', {
      _investorOrganizationId: investorId,
      _transactionId: { $in: agreed },
      archivedDateTime: null,
    });
  }

  // ---- investee ----------------------------------------------------------

  /** The totals across all of the investee's own transactions and every investor position in them. */
  async investeeSummary(actor: AuthenticatedUser): Promise<PortalSummaryView> {
    const investeeId = new Types.ObjectId(actor.access._organizationId);
    const live = await this.transactions.find({ _investeeOrganizationId: investeeId, archivedDateTime: null }).select('_id').lean();
    const positions = await this.positions
      .find({ _transactionId: { $in: live.map((item) => item._id) }, archivedDateTime: null })
      .lean<PositionLean[]>();
    const openAlertCount = await this.alerts.openCounts(live.map((item) => item._id), { kind: 'investee' });
    return this.summaryOf(live.length, positions, openAlertCount);
  }

  async investeeTransactions(actor: AuthenticatedUser, query: SearchSortQueryDto): Promise<SkipLimitPage<TransactionView>> {
    const investeeId = new Types.ObjectId(actor.access._organizationId);
    const { skip, limit } = readSkipLimit(query);
    const page = await paginateBySkip<TransactionDocument, TransactionLean>(this.transactions, {
      filter: { _investeeOrganizationId: investeeId, archivedDateTime: null, ...searchFilter<TransactionDocument>(SEARCH_FIELDS, query.search) },
      sort: readSort(query, TRANSACTION_SORTS, { startDate: -1 }),
      skip,
      limit,
    });
    const positions = await this.positions
      .find({ _transactionId: { $in: page.items.map((item) => item._id) }, archivedDateTime: null })
      .lean<PositionLean[]>();
    const repaid = await this.repayments.repaidByPosition(positions.map((position) => position._id));
    return {
      ...page,
      items: page.items.map((item) =>
        toTransactionView(item, positions.filter((position) => position._transactionId.equals(item._id)), repaid),
      ),
    };
  }

  async investeeTransaction(actor: AuthenticatedUser, id: string): Promise<InvesteeTransactionDetailView> {
    const investeeId = new Types.ObjectId(actor.access._organizationId);
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions
      .findOne({ _id: id, _investeeOrganizationId: investeeId, archivedDateTime: null })
      .lean<TransactionLean>();
    if (!transaction) throw notFound();
    const [positions, agreements] = await Promise.all([
      this.positions.find({ _transactionId: transaction._id, archivedDateTime: null }).sort({ _id: 1 }).lean<PositionLean[]>(),
      this.agreements.find({ _transactionId: transaction._id, archivedDateTime: null }).lean<AgreementLean[]>(),
    ]);
    // R3: the investors that can see these records are those with a live agreement and a live position.
    const investorsWithAccess = agreements
      .map((agreement) => ({
        agreement,
        position: positions.find((position) => position._investorOrganizationId.equals(agreement._investorOrganizationId)),
      }))
      .filter((entry): entry is { agreement: AgreementLean; position: PositionLean } => entry.position !== undefined)
      .map(({ agreement, position }) => ({
        _investorOrganizationId: agreement._investorOrganizationId.toHexString(),
        investorName: position.investorName,
        startDate: agreement.startDate,
      }));
    return { ...(await this.detailOf(transaction, positions)), investorsWithAccess };
  }

  private async summaryOf(transactionCount: number, positions: PositionLean[], openAlertCount: number): Promise<PortalSummaryView> {
    const repaid = await this.repayments.repaidByPosition(positions.map((position) => position._id));
    return {
      transactionCount,
      openAlertCount,
      totals: sumExposure(
        positions.map((position) => amountsOf(position, repaid)),
        TRANSACTION_CURRENCY,
      ),
    };
  }

  /** A transaction with the given positions only, each carrying its instalments and repayment ledger. */
  private async detailOf(transaction: TransactionLean, positions: PositionLean[]): Promise<TransactionDetailView> {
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
}

function ownAgreement(agreement: AgreementLean): InvestorAgreementView {
  return { reference: agreement.reference, startDate: agreement.startDate };
}
