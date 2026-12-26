import { money } from '../../../money/money.js';
import { PriceReader } from '../../prices/price-reader.service.js';
import { businessCalendarDate } from '../../../time/business-day.js';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../../auth/access/session-access.js';
import { TransactionService, type ClientSession } from '../../../database/transaction.service.js';
import { ActivityAction } from '../../../entities/domains/activity/activity-action.enum.js';
import { AlertStatus } from '../../../entities/domains/alerts/alert-risk-type.enum.js';
import { Alert, type AlertDocument } from '../../../entities/domains/alerts/alert.schema.js';
import { Milestone, type MilestoneDocument } from '../../../entities/domains/schedules/milestone.schema.js';
import { MonitoringDate, type MonitoringDateDocument } from '../../../entities/domains/schedules/monitoring-date.schema.js';
import { Position, type PositionDocument } from '../../../entities/domains/transactions/position.schema.js';
import { TransactionStatus } from '../../../entities/domains/transactions/transaction-status.enum.js';
import { Transaction, type TransactionDocument } from '../../../entities/domains/transactions/transaction.schema.js';
import { AppLogger } from '../../../logging/app-logger.service.js';
import { ClockService } from '../../../time/clock.service.js';
import { ActivityService } from '../../activity/activity.service.js';
import { invalidState, notFound } from '../../domain-errors.js';
import { VerificationReader } from '../reports/verification-reader.service.js';
import { RepaymentReader } from '../repayment-reader.service.js';
import { ScheduleReader } from '../schedule-reader.service.js';
import type { PositionLean, TransactionLean } from '../transaction-views.js';
import { alertKey, evaluateRisks, type DesiredAlert, type RiskFacts } from './alert-rules.js';
import { toAlertView, type AlertLean, type AlertView } from './alert-views.js';

const MAX_ALERTS_SHOWN = 200;

/** Who may see an alert (R1, R24): staff see all; others never see staff-only ones, and a repayment alert is its investor's. */
export type AlertAudience = { kind: 'staff' } | { kind: 'investee' } | { kind: 'investor'; investorOrganizationId: Types.ObjectId };

const audienceFilter = (audience: AlertAudience): Record<string, unknown> => {
  switch (audience.kind) {
    case 'staff':
      return {};
    case 'investee':
      return { staffOnly: false };
    case 'investor':
      return { staffOnly: false, $or: [{ _investorOrganizationId: null }, { _investorOrganizationId: audience.investorOrganizationId }] };
  }
};

/**
 * Alerts (README R20 to R26, R34, R38, R39, R41). The rules in `alert-rules.ts` say which risks should be open;
 * this service keeps the stored alerts in line with them: it raises what is missing, updates what is open, and
 * flags an open alert as ready to resolve once its gap has closed (R34). Only a person resolves one, with a note
 * (R26). One open alert per risk is held by a unique index, so two evaluations at once cannot make a duplicate (R25).
 */
@Injectable()
export class AlertsService {
  constructor(
    @InjectModel(Alert.name) private readonly alerts: Model<AlertDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Position.name) private readonly positions: Model<PositionDocument>,
    @InjectModel(Milestone.name) private readonly milestones: Model<MilestoneDocument>,
    @InjectModel(MonitoringDate.name) private readonly monitoringDates: Model<MonitoringDateDocument>,
    private readonly schedules: ScheduleReader,
    private readonly verification: VerificationReader,
    private readonly repayments: RepaymentReader,
    private readonly prices: PriceReader,
    private readonly activity: ActivityService,
    private readonly database: TransactionService,
    private readonly clock: ClockService,
    private readonly logger: AppLogger,
  ) {}

  // ---- evaluation ----------------------------------------------------------

  /**
   * Brings a transaction's alerts in line with the rules. A closed or archived transaction is read-only (R36)
   * and has nothing to raise. Safe to run twice, or at the same time as itself.
   *
   * It runs in one database transaction that first touches the transaction's own record. Closing the transaction
   * and every other evaluation touch the same record, so they cannot overlap: a close cannot slip in between an
   * alert being raised and the open-alert check, and an evaluation that read older facts is run again on fresh
   * ones instead of overwriting a newer result. The facts are read inside the attempt, so a re-run always sees them anew.
   */
  async evaluate(transactionId: Types.ObjectId): Promise<void> {
    await this.database.runTransaction(async (session) => {
      const transaction = await this.transactions
        .findOneAndUpdate(
          { _id: transactionId, archivedDateTime: null, status: { $ne: TransactionStatus.Closed } },
          { $set: { updatedAt: this.clock.now() } },
          { session, returnDocument: 'after' },
        )
        .lean<TransactionLean>();
      if (!transaction) return;
      const desired = evaluateRisks(await this.factsOf(transaction));
      const open = await this.alerts.find({ _transactionId: transactionId, status: AlertStatus.Open }).session(session).lean<AlertLean[]>();
      const openByKey = new Map(open.map((alert) => [alertKey({ riskType: alert.riskType, subjectId: alert._subjectId?.toHexString() ?? null }), alert]));
      const wanted = new Set<string>();

      for (const risk of desired) {
        const key = alertKey(risk);
        wanted.add(key);
        const held = openByKey.get(key);
        if (held) {
          await this.refresh(held._id, risk, session);
        } else {
          await this.alerts.create([this.newAlert(transactionId, risk)], { session });
        }
      }
      // R34: nothing in the rules asks for it any more, so it is ready to resolve. A person still resolves it (R26).
      for (const [key, alert] of openByKey) {
        if (!wanted.has(key) && !alert.readyToResolve) {
          await this.alerts.updateOne({ _id: alert._id, status: AlertStatus.Open }, { $set: { readyToResolve: true } }, { session });
        }
      }
    });
  }

  /** The daily check (R38) hands over ids as text. */
  async evaluateById(transactionId: string): Promise<void> {
    await this.evaluate(new Types.ObjectId(transactionId));
  }

  /**
   * Evaluates after a change that has already been saved. A failure here must not turn a saved change into an
   * error for the person, so it is logged; the daily check (R38) puts it right.
   */
  async reevaluate(transactionId: Types.ObjectId): Promise<void> {
    try {
      await this.evaluate(transactionId);
    } catch (error) {
      this.logger.error(`Alert evaluation failed for transaction ${transactionId.toHexString()}.`, error);
    }
  }

  /** The transactions that are open and could have something to raise: the daily check covers these (R38). */
  async openTransactionIds(): Promise<string[]> {
    const found = await this.transactions.find({ status: TransactionStatus.Active, archivedDateTime: null }).select('_id').sort({ _id: 1 }).lean();
    return found.map((item) => item._id.toHexString());
  }

  private async factsOf(transaction: TransactionLean): Promise<RiskFacts> {
    const [milestones, monitoringDates, positions, verification, market] = await Promise.all([
      this.milestones.find({ _transactionId: transaction._id, archivedDateTime: null }).lean(),
      this.monitoringDates.find({ _transactionId: transaction._id, archivedDateTime: null }).lean(),
      this.positions.find({ _transactionId: transaction._id, archivedDateTime: null }).lean<PositionLean[]>(),
      this.verification.factsOf(transaction._id),
      this.prices.usableNairaPrice(transaction.commodity),
    ]);
    const positionIds = positions.map((position) => position._id);
    const repaid = await this.repayments.repaidByPosition(positionIds);
    const instalments = await this.schedules.instalmentsOf(positionIds, repaid);
    const investorOf = new Map(positions.map((position) => [position._id.toHexString(), position._investorOrganizationId.toHexString()]));
    return {
      today: this.schedules.today(),
      expectedKilograms: transaction.expectedVolumeQuantity,
      shortfallThresholdBasisPoints: transaction.shortfallThresholdBasisPoints,
      currency: transaction.currency,
      marketPrice: market
        ? {
            amountPerTonne: market.naira,
            projectedSellingPrice: money(transaction.projectedSellingPriceAmount, transaction.currency),
            label: market.view.label ?? '',
            priceDate: market.view.observedDate ?? businessCalendarDate(market.view.updatedDateTime ?? this.clock.now()),
          }
        : null,
      verifiedKilograms: verification.verifiedKilograms,
      procurementComplete: verification.procurementComplete,
      milestones: milestones.map((milestone) => ({
        id: milestone._id.toHexString(),
        name: milestone.name,
        kind: milestone.kind,
        dueDate: milestone.dueDate,
        met: verification.metMilestoneIds.has(milestone._id.toHexString()),
      })),
      monitoringDates: monitoringDates.map((date) => ({
        id: date._id.toHexString(),
        scheduledDate: date.scheduledDate,
        done: verification.doneMonitoringDateIds.has(date._id.toHexString()),
      })),
      instalments: [...instalments.values()].flat().map((instalment) => ({
        id: instalment._id,
        investorOrganizationId: investorOf.get(instalment._positionId)!,
        dueDate: instalment.dueDate,
        amount: instalment.amount.amount,
        paid: instalment.paid.amount,
      })),
    };
  }

  private newAlert(transactionId: Types.ObjectId, risk: DesiredAlert): Partial<Alert> {
    return {
      _transactionId: transactionId,
      riskType: risk.riskType,
      _subjectId: risk.subjectId ? new Types.ObjectId(risk.subjectId) : null,
      _investorOrganizationId: risk.investorOrganizationId ? new Types.ObjectId(risk.investorOrganizationId) : null,
      staffOnly: risk.staffOnly,
      severity: risk.severity,
      status: AlertStatus.Open,
      readyToResolve: false,
      subjectName: risk.subjectName,
      dueDate: risk.dueDate,
      shortfallBasisPoints: risk.shortfallBasisPoints,
      priceBelowBasisPoints: risk.priceBelowBasisPoints,
      priceLabel: risk.priceLabel,
      priceDate: risk.priceDate,
      unpaidAmount: risk.unpaidAmount,
      currency: risk.currency,
      raisedDateTime: this.clock.now(),
    };
  }

  /** R25: re-evaluation updates the open alert instead of adding another. */
  private async refresh(id: Types.ObjectId, risk: DesiredAlert, session: ClientSession): Promise<void> {
    await this.alerts.updateOne(
      { _id: id, status: AlertStatus.Open },
      {
        $set: {
          severity: risk.severity,
          subjectName: risk.subjectName,
          dueDate: risk.dueDate,
          shortfallBasisPoints: risk.shortfallBasisPoints,
          priceBelowBasisPoints: risk.priceBelowBasisPoints,
          priceLabel: risk.priceLabel,
          priceDate: risk.priceDate,
          unpaidAmount: risk.unpaidAmount,
          currency: risk.currency,
          readyToResolve: false,
        },
      },
      { session },
    );
  }

  // ---- reading -------------------------------------------------------------

  /** Alerts on one transaction for the given audience, open first then resolved, newest first. */
  async listFor(transactionId: Types.ObjectId, audience: AlertAudience): Promise<AlertView[]> {
    const found = await this.alerts
      .find({ _transactionId: transactionId, ...audienceFilter(audience) })
      .sort({ status: -1, _id: -1 })
      .limit(MAX_ALERTS_SHOWN)
      .lean<AlertLean[]>();
    return found.map(toAlertView);
  }

  /** How many open alerts each of the given transactions has, for the dashboards. */
  async openCounts(transactionIds: readonly Types.ObjectId[], audience: AlertAudience): Promise<number> {
    if (transactionIds.length === 0) return 0;
    return this.alerts.countDocuments({ _transactionId: { $in: [...transactionIds] }, status: AlertStatus.Open, ...audienceFilter(audience) });
  }

  // ---- resolving -----------------------------------------------------------

  /** R26: a person resolves an alert with a note. It stays in history. */
  async resolve(actor: AuthenticatedUser, transactionId: string, alertId: string, note: string): Promise<AlertView> {
    if (!isValidObjectId(transactionId) || !isValidObjectId(alertId)) throw notFound();
    const txId = new Types.ObjectId(transactionId);
    const alert = await this.alerts.findOne({ _id: alertId, _transactionId: txId }).lean<AlertLean>();
    if (!alert) throw notFound();
    if (alert.status === AlertStatus.Resolved) throw invalidState('This alert is already resolved.');
    const now = this.clock.now();
    let resolved: AlertLean | null = null;
    await this.database.runTransaction(async (session) => {
      resolved = await this.alerts.findOneAndUpdate(
        { _id: alert._id, status: AlertStatus.Open },
        {
          $set: {
            status: AlertStatus.Resolved,
            resolutionNote: note,
            resolvedBy: {
              _userId: new Types.ObjectId(actor._userId),
              firstName: actor.access.firstName,
              ...(actor.access.middleName ? { middleName: actor.access.middleName } : {}),
              lastName: actor.access.lastName,
              occurredDateTime: now,
            },
          },
        },
        { session, returnDocument: 'after' },
      ).lean<AlertLean>();
      if (!resolved) throw invalidState('This alert is already resolved.');
      await this.activity.record(
        {
          _userId: new Types.ObjectId(actor._userId),
          _organizationId: new Types.ObjectId(actor.access._organizationId),
          action: ActivityAction.AlertResolved,
          _targetTransactionId: txId,
        },
        session,
      );
    });
    // Resolving does not hide a risk that is still real: the next evaluation (a publication, a change or the daily check) raises it again.
    return toAlertView(resolved!);
  }

  /** R36: a transaction closes only when no alert is open. Read inside the closing transaction. */
  async hasOpenAlert(transactionId: Types.ObjectId, session: ClientSession): Promise<boolean> {
    return (await this.alerts.exists({ _transactionId: transactionId, status: AlertStatus.Open }).session(session)) !== null;
  }
}
