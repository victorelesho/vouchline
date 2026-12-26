import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model, type UpdateQuery } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../database/transaction.service.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import { Agreement, type AgreementDocument } from '../../entities/domains/agreements/agreement.schema.js';
import { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import { OrganizationStatus } from '../../entities/domains/organizations/organization-status.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../../entities/domains/organizations/organization.schema.js';
import { Position, type PositionDocument } from '../../entities/domains/transactions/position.schema.js';
import {
  Transaction,
  type TransactionDocument,
} from '../../entities/domains/transactions/transaction.schema.js';
import { ClockService } from '../../time/clock.service.js';
import { ActivityService } from '../activity/activity.service.js';
import { invalidInput, invalidState, notFound, staleRecord } from '../domain-errors.js';
import type { CreateAgreementDto, UpdateAgreementDto } from './dto/agreement.dto.js';
import { assertOpen } from './transaction-state.js';
import type { TransactionLean } from './transaction-views.js';

export interface AgreementView {
  _id: string;
  _transactionId: string;
  _investorOrganizationId: string;
  investorName: string;
  _investeeOrganizationId: string;
  reference: string;
  startDate: Date;
  /** What the screen last read; sent back with a change so a clash is caught. */
  version: number;
  createdAt: Date;
}

export type AgreementLean = Agreement & { _id: Types.ObjectId; __v: number; createdAt: Date };

const DUPLICATE_KEY = 11000;

/**
 * Investment agreements (R4). They are the only thing that gives an investor
 * read access to a transaction. Only the Vouchline owner writes them; the
 * investor and investee have no route that changes or ends one. Every change
 * is recorded in the activity history (R42), and nothing is deleted.
 */
@Injectable()
export class AgreementsService {
  constructor(
    @InjectModel(Agreement.name) private readonly agreements: Model<AgreementDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Position.name) private readonly positions: Model<PositionDocument>,
    @InjectModel(Organization.name) private readonly organizations: Model<OrganizationDocument>,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
  ) {}

  async list(transactionId: string): Promise<AgreementView[]> {
    const transaction = await this.findTransaction(transactionId);
    const live = await this.agreements
      .find({ _transactionId: transaction._id, archivedDateTime: null })
      .sort({ _id: 1 })
      .lean<AgreementLean[]>();
    return this.toViews(live);
  }

  async create(actor: AuthenticatedUser, transactionId: string, dto: CreateAgreementDto): Promise<AgreementView> {
    const transaction = await this.findTransaction(transactionId);
    assertOpen(transaction);
    const investor = await this.activeInvestor(dto._investorOrganizationId);
    const position = await this.positions.exists({
      _transactionId: transaction._id,
      _investorOrganizationId: investor._id,
      archivedDateTime: null,
    });
    if (!position) throw invalidState('The investor must hold a position in this transaction first.');
    const agreementId = new Types.ObjectId();

    try {
      await this.database.runTransaction(async (session) => {
        await this.agreements.create(
          [
            {
              _id: agreementId,
              _transactionId: transaction._id,
              _investorOrganizationId: investor._id,
              _investeeOrganizationId: transaction._investeeOrganizationId,
              reference: dto.reference,
              startDate: new Date(dto.startDate),
            },
          ],
          { session },
        );
        await this.record(actor, ActivityAction.AgreementCreated, transaction._id, investor._id, session);
      });
    } catch (error) {
      throw this.translateDuplicate(error);
    }
    return this.viewOne(agreementId);
  }

  async update(
    actor: AuthenticatedUser,
    transactionId: string,
    agreementId: string,
    dto: UpdateAgreementDto,
  ): Promise<AgreementView> {
    const transaction = await this.findTransaction(transactionId);
    assertOpen(transaction);
    const agreement = await this.findLiveAgreement(transaction, agreementId);
    const set: UpdateQuery<AgreementDocument>['$set'] = {};
    if (dto.reference !== undefined) set.reference = dto.reference;
    if (dto.startDate !== undefined) set.startDate = new Date(dto.startDate);
    if (Object.keys(set).length === 0) throw invalidInput('Change at least one field.');

    try {
      await this.database.runTransaction(async (session) => {
        await this.change(agreement._id, dto.version, { $set: set }, session);
        await this.record(
          actor,
          ActivityAction.AgreementUpdated,
          transaction._id,
          agreement._investorOrganizationId,
          session,
        );
      });
    } catch (error) {
      throw this.translateDuplicate(error);
    }
    return this.viewOne(agreement._id);
  }

  /** Removes an agreement entered by mistake. The investor loses access at once; the record is kept. */
  async archive(actor: AuthenticatedUser, transactionId: string, agreementId: string, version: number): Promise<void> {
    const transaction = await this.findTransaction(transactionId);
    assertOpen(transaction);
    const agreement = await this.findLiveAgreement(transaction, agreementId);
    await this.database.runTransaction(async (session) => {
      await this.change(agreement._id, version, { $set: { archivedDateTime: this.clock.now() } }, session);
      await this.record(
        actor,
        ActivityAction.AgreementArchived,
        transaction._id,
        agreement._investorOrganizationId,
        session,
      );
    });
  }

  // ---- helpers -----------------------------------------------------------

  private async change(
    id: Types.ObjectId,
    version: number,
    update: UpdateQuery<AgreementDocument>,
    session: ClientSession,
  ): Promise<void> {
    const changed = await this.agreements.findOneAndUpdate(
      { _id: id, __v: version, archivedDateTime: null },
      { ...update, $inc: { __v: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!changed) throw staleRecord();
  }

  private async findTransaction(id: string): Promise<TransactionLean> {
    if (!isValidObjectId(id)) throw notFound();
    const transaction = await this.transactions.findById(id).lean<TransactionLean>();
    if (!transaction) throw notFound();
    return transaction;
  }

  private async findLiveAgreement(transaction: TransactionLean, id: string): Promise<AgreementLean> {
    if (!isValidObjectId(id)) throw notFound();
    const agreement = await this.agreements
      .findOne({ _id: id, _transactionId: transaction._id, archivedDateTime: null })
      .lean<AgreementLean>();
    if (!agreement) throw notFound();
    return agreement;
  }

  private async activeInvestor(id: string): Promise<OrganizationDocument> {
    if (!isValidObjectId(id)) throw notFound();
    const organization = await this.organizations.findById(id);
    if (!organization || organization.domain !== OrganizationDomain.Investor) throw notFound();
    if (organization.status !== OrganizationStatus.Active) throw invalidState('This organization is not active.');
    return organization;
  }

  /** The unique indexes decide who wins when two requests clash, so there is no racy pre-check. */
  private translateDuplicate(error: unknown): unknown {
    const failure = error as { code?: number; keyPattern?: Record<string, unknown> };
    if (failure?.code !== DUPLICATE_KEY || !failure.keyPattern) return error;
    if ('reference' in failure.keyPattern) {
      return invalidState('This investor already has an agreement with this reference.');
    }
    return invalidState('This investor already has an agreement for this transaction.');
  }

  private async viewOne(id: Types.ObjectId): Promise<AgreementView> {
    const agreement = await this.agreements.findById(id).lean<AgreementLean>();
    return (await this.toViews([agreement!]))[0]!;
  }

  private async toViews(agreements: AgreementLean[]): Promise<AgreementView[]> {
    const investors = await this.organizations
      .find({ _id: { $in: agreements.map((agreement) => agreement._investorOrganizationId) } })
      .select('name')
      .lean();
    const nameById = new Map(investors.map((investor) => [investor._id.toHexString(), investor.name]));
    return agreements.map((agreement) => ({
      _id: agreement._id.toHexString(),
      _transactionId: agreement._transactionId.toHexString(),
      _investorOrganizationId: agreement._investorOrganizationId.toHexString(),
      investorName: nameById.get(agreement._investorOrganizationId.toHexString()) ?? '',
      _investeeOrganizationId: agreement._investeeOrganizationId.toHexString(),
      reference: agreement.reference,
      startDate: agreement.startDate,
      version: agreement.__v,
      createdAt: agreement.createdAt,
    }));
  }

  private record(
    actor: AuthenticatedUser,
    action: ActivityAction,
    transactionId: Types.ObjectId,
    investorId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    return this.activity.record(
      {
        _userId: new Types.ObjectId(actor._userId),
        _organizationId: new Types.ObjectId(actor.access._organizationId),
        action,
        _targetTransactionId: transactionId,
        _targetOrganizationId: investorId,
      },
      session,
    );
  }
}
