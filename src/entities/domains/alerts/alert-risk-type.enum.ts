/** What an alert is about (README R20 to R24, R40). */
export enum AlertRiskType {
  /** R20, R21: verified volume is short of what was expected by more than the threshold. */
  Shortfall = 'SHORTFALL',
  /** R22: a milestone is past due and not verified as met. */
  MilestoneOverdue = 'MILESTONE_OVERDUE',
  /** R23: a scheduled repayment is past due and not fully paid. */
  RepaymentOverdue = 'REPAYMENT_OVERDUE',
  /** R24: a monitoring exercise is past its scheduled date. Vouchline only. */
  MonitoringOverdue = 'MONITORING_OVERDUE',
  /** R40: the converted market price is more than 10% below the projected selling price. */
  PriceAdverse = 'PRICE_ADVERSE',
}

export enum AlertSeverity {
  High = 'HIGH',
  Medium = 'MEDIUM',
}

export enum AlertStatus {
  Open = 'OPEN',
  Resolved = 'RESOLVED',
}

export enum RecommendationStatus {
  Open = 'OPEN',
  Done = 'DONE',
}
