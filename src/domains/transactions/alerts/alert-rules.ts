import { AlertRiskType, AlertSeverity } from '../../../entities/domains/alerts/alert-risk-type.enum.js';
import { MilestoneKind } from '../../../entities/domains/schedules/milestone-kind.enum.js';
import type { Currency } from '../../../money/currency.js';
import { isBelowByMoreThan, ratioInBasisPoints, type Money } from '../../../money/money.js';
import { shortfallBasisPoints, volume } from '../../../money/volume.js';

/** Everything the rules need, read from the records. All dates are calendar dates (midnight UTC). */
export interface RiskFacts {
  today: Date;
  expectedKilograms: number;
  shortfallThresholdBasisPoints: number;
  currency: Currency;
  verifiedKilograms: number | null;
  procurementComplete: boolean;
  milestones: ReadonlyArray<{ id: string; name: string; kind: MilestoneKind; dueDate: Date; met: boolean }>;
  monitoringDates: ReadonlyArray<{ id: string; scheduledDate: Date; done: boolean }>;
  instalments: ReadonlyArray<{ id: string; investorOrganizationId: string; dueDate: Date; amount: number; paid: number }>;
  /** The naira market price per tonne, only when it is current (never outdated or unavailable, R40). Null otherwise. */
  marketPrice: { amountPerTonne: Money; projectedSellingPrice: Money; label: string; priceDate: Date } | null;
}

/** One risk the rules say should be open right now. */
export interface DesiredAlert {
  riskType: AlertRiskType;
  /** The milestone, instalment or monitoring date it is about; null for the whole transaction (R25). */
  subjectId: string | null;
  investorOrganizationId: string | null;
  staffOnly: boolean;
  severity: AlertSeverity;
  subjectName: string | null;
  dueDate: Date | null;
  shortfallBasisPoints: number | null;
  priceBelowBasisPoints: number | null;
  priceLabel: string | null;
  priceDate: Date | null;
  unpaidAmount: number | null;
  currency: Currency | null;
}

/** R40: an adverse price is one more than 10% below the projected selling price. */
export const ADVERSE_PRICE_THRESHOLD_BASIS_POINTS = 1000;

const isPast = (date: Date, today: Date): boolean => date.getTime() < today.getTime();

/** The key that identifies one open alert (R25). */
export const alertKey = (alert: Pick<DesiredAlert, 'riskType' | 'subjectId'>): string => `${alert.riskType}:${alert.subjectId ?? ''}`;

/**
 * R20: the shortfall is assessed once a published verified volume exists and either procurement is reported
 * complete or the procurement milestone date has passed.
 */
function shortfallAlert(facts: RiskFacts): DesiredAlert | null {
  if (facts.verifiedKilograms === null || facts.expectedKilograms === 0) return null;
  const procurementDatePassed = facts.milestones.some((milestone) => milestone.kind === MilestoneKind.Procurement && isPast(milestone.dueDate, facts.today));
  if (!facts.procurementComplete && !procurementDatePassed) return null;
  const shortfall = shortfallBasisPoints(volume(facts.expectedKilograms), volume(facts.verifiedKilograms));
  // R21: greater than the threshold.
  if (shortfall <= facts.shortfallThresholdBasisPoints) return null;
  return {
    riskType: AlertRiskType.Shortfall,
    subjectId: null,
    investorOrganizationId: null,
    staffOnly: false,
    // R39: HIGH at twice the threshold or more.
    severity: shortfall >= facts.shortfallThresholdBasisPoints * 2 ? AlertSeverity.High : AlertSeverity.Medium,
    subjectName: null,
    dueDate: null,
    shortfallBasisPoints: shortfall,
    priceBelowBasisPoints: null,
    priceLabel: null,
    priceDate: null,
    unpaidAmount: null,
    currency: null,
  };
}

/** R40: raised from a current converted market price only; the alert states the price's label and date. */
function adversePriceAlert(facts: RiskFacts): DesiredAlert | null {
  const price = facts.marketPrice;
  if (!price || price.projectedSellingPrice.amount === 0) return null;
  if (!isBelowByMoreThan(price.amountPerTonne, price.projectedSellingPrice, ADVERSE_PRICE_THRESHOLD_BASIS_POINTS)) return null;
  const below = 10_000 - ratioInBasisPoints(price.amountPerTonne, price.projectedSellingPrice);
  return {
    riskType: AlertRiskType.PriceAdverse,
    subjectId: null,
    investorOrganizationId: null,
    staffOnly: false,
    severity: AlertSeverity.Medium,
    subjectName: null,
    dueDate: null,
    shortfallBasisPoints: null,
    priceBelowBasisPoints: below,
    priceLabel: price.label,
    priceDate: price.priceDate,
    unpaidAmount: null,
    currency: null,
  };
}

/** The risks that should be open for a transaction today (R20 to R24, R39). Pure: no clock, no database. */
export function evaluateRisks(facts: RiskFacts): DesiredAlert[] {
  const desired: DesiredAlert[] = [];
  const shortfall = shortfallAlert(facts);
  if (shortfall) desired.push(shortfall);
  const adverse = adversePriceAlert(facts);
  if (adverse) desired.push(adverse);

  for (const milestone of facts.milestones) {
    // R22 and R37: not met unless a published report says so.
    if (milestone.met || !isPast(milestone.dueDate, facts.today)) continue;
    desired.push({
      riskType: AlertRiskType.MilestoneOverdue,
      subjectId: milestone.id,
      investorOrganizationId: null,
      staffOnly: false,
      severity: AlertSeverity.Medium,
      subjectName: milestone.name,
      dueDate: milestone.dueDate,
      shortfallBasisPoints: null,
      priceBelowBasisPoints: null,
      priceLabel: null,
      priceDate: null,
      unpaidAmount: null,
      currency: null,
    });
  }

  for (const instalment of facts.instalments) {
    if (instalment.paid >= instalment.amount || !isPast(instalment.dueDate, facts.today)) continue;
    desired.push({
      riskType: AlertRiskType.RepaymentOverdue,
      subjectId: instalment.id,
      investorOrganizationId: instalment.investorOrganizationId,
      staffOnly: false,
      severity: AlertSeverity.High,
      subjectName: null,
      dueDate: instalment.dueDate,
      shortfallBasisPoints: null,
      priceBelowBasisPoints: null,
      priceLabel: null,
      priceDate: null,
      unpaidAmount: instalment.amount - instalment.paid,
      currency: facts.currency,
    });
  }

  for (const visit of facts.monitoringDates) {
    if (visit.done || !isPast(visit.scheduledDate, facts.today)) continue;
    desired.push({
      riskType: AlertRiskType.MonitoringOverdue,
      subjectId: visit.id,
      investorOrganizationId: null,
      staffOnly: true,
      severity: AlertSeverity.Medium,
      subjectName: null,
      dueDate: visit.scheduledDate,
      shortfallBasisPoints: null,
      priceBelowBasisPoints: null,
      priceLabel: null,
      priceDate: null,
      unpaidAmount: null,
      currency: null,
    });
  }
  return desired;
}
