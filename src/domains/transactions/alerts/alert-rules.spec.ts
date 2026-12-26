import { describe, expect, it } from 'vitest';
import { AlertRiskType, AlertSeverity } from '../../../entities/domains/alerts/alert-risk-type.enum.js';
import { MilestoneKind } from '../../../entities/domains/schedules/milestone-kind.enum.js';
import { Currency } from '../../../money/currency.js';
import { evaluateRisks, type RiskFacts } from './alert-rules.js';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const base: RiskFacts = {
  today: day('2026-06-10'),
  expectedKilograms: 100_000,
  shortfallThresholdBasisPoints: 1000,
  currency: Currency.Ngn,
  verifiedKilograms: null,
  procurementComplete: false,
  milestones: [],
  monitoringDates: [],
  instalments: [],
  marketPrice: null,
};
const procurementDue = (dueDate: string, met = false) => ({ id: 'm1', name: 'Procurement complete', kind: MilestoneKind.Procurement, dueDate: day(dueDate), met });

describe('R20 and R21: the procurement shortfall', () => {
  it('is not assessed before there is a verified volume', () => {
    expect(evaluateRisks({ ...base, milestones: [procurementDue('2026-06-01')] }).filter((a) => a.riskType === AlertRiskType.Shortfall)).toEqual([]);
  });

  it('is not assessed while procurement is not reported complete and its date has not passed', () => {
    expect(evaluateRisks({ ...base, verifiedKilograms: 80_000, milestones: [procurementDue('2026-07-01')] })).toEqual([]);
  });

  it('is assessed once the procurement date has passed, and a 20% shortfall with a 10% threshold is HIGH', () => {
    const [alert] = evaluateRisks({ ...base, verifiedKilograms: 80_000, milestones: [procurementDue('2026-06-01')] });
    expect(alert).toMatchObject({ riskType: AlertRiskType.Shortfall, shortfallBasisPoints: 2000, severity: AlertSeverity.High, subjectId: null });
  });

  it('is assessed once procurement is reported complete, even before the date', () => {
    const alerts = evaluateRisks({ ...base, verifiedKilograms: 85_000, procurementComplete: true, milestones: [procurementDue('2026-07-01')] });
    expect(alerts).toHaveLength(1);
    // R39: above the threshold but under twice it is MEDIUM.
    expect(alerts[0]).toMatchObject({ shortfallBasisPoints: 1500, severity: AlertSeverity.Medium });
  });

  it('R21: a shortfall equal to the threshold raises nothing', () => {
    expect(evaluateRisks({ ...base, verifiedKilograms: 90_000, procurementComplete: true })).toEqual([]);
  });
});

describe('R22 to R24: dates that have passed', () => {
  it('R22: raises an overdue milestone alert only when it is past due and not met', () => {
    expect(evaluateRisks({ ...base, milestones: [procurementDue('2026-06-09')] })).toHaveLength(1);
    expect(evaluateRisks({ ...base, milestones: [procurementDue('2026-06-09', true)] })).toEqual([]);
    expect(evaluateRisks({ ...base, milestones: [procurementDue('2026-06-10')] })).toEqual([]);
  });

  it('R23: an unpaid instalment past due is HIGH and belongs to its investor; a paid one raises nothing', () => {
    const overdue = { id: 'i1', investorOrganizationId: 'a', dueDate: day('2026-06-01'), amount: 5_000, paid: 2_000 };
    const [alert] = evaluateRisks({ ...base, instalments: [overdue, { ...overdue, id: 'i2', paid: 5_000 }] });
    expect(alert).toMatchObject({ riskType: AlertRiskType.RepaymentOverdue, severity: AlertSeverity.High, unpaidAmount: 3_000, investorOrganizationId: 'a', staffOnly: false });
  });

  it('R24: a monitoring date past with no report is for Vouchline only', () => {
    const [alert] = evaluateRisks({ ...base, monitoringDates: [{ id: 'v1', scheduledDate: day('2026-06-01'), done: false }] });
    expect(alert).toMatchObject({ riskType: AlertRiskType.MonitoringOverdue, staffOnly: true, severity: AlertSeverity.Medium });
    expect(evaluateRisks({ ...base, monitoringDates: [{ id: 'v1', scheduledDate: day('2026-06-01'), done: true }] })).toEqual([]);
  });
});

describe('R40: the adverse price alert', () => {
  const projected = { amount: 120_000_000, currency: Currency.Ngn };
  const priced = (marketAmount: number | null) => ({
    ...base,
    marketPrice: marketAmount === null ? null : { amountPerTonne: { amount: marketAmount, currency: Currency.Ngn }, projectedSellingPrice: projected, label: 'SIMULATED', priceDate: day('2026-06-01') },
  });
  const adverse = (facts: RiskFacts) => evaluateRisks(facts).filter((risk) => risk.riskType === AlertRiskType.PriceAdverse);

  it('is raised when the market price is more than 10% below the projected selling price, stating the label and date', () => {
    const [alert] = adverse(priced(100_000_000));
    expect(alert).toMatchObject({ severity: AlertSeverity.Medium, priceBelowBasisPoints: 1667, priceLabel: 'SIMULATED', staffOnly: false, subjectId: null });
    expect(alert?.priceDate?.toISOString()).toBe('2026-06-01T00:00:00.000Z');
  });

  it('is not raised at exactly 10% below, or above', () => {
    expect(adverse(priced(108_000_000))).toHaveLength(0);
    expect(adverse(priced(130_000_000))).toHaveLength(0);
    expect(adverse(priced(107_999_999))).toHaveLength(1);
  });

  it('is never raised from an outdated or unavailable price (the reader gives none)', () => {
    expect(adverse(priced(null))).toHaveLength(0);
  });
});
