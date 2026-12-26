import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';
import { ReportActor, ReportActorSchema } from '../reports/monitoring-report.schema.js';
import { AlertRiskType, AlertSeverity, AlertStatus } from './alert-risk-type.enum.js';

/**
 * A risk on a transaction (README R20 to R26). Alerts are raised and updated by the system and closed only
 * by a person with a note; they are never deleted. The text people read is built from these fields when it
 * is shown, so it can never carry another investor's position (R27).
 */
@Schema({ collection: 'alerts', timestamps: true })
export class Alert {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(AlertRiskType), required: true, immutable: true })
  riskType: AlertRiskType;

  // The milestone, instalment or monitoring date the risk is about. Null for a risk about the whole transaction.
  // Always stored (never left out) so the one-open-alert index (R25) treats "none" the same everywhere.
  @Prop({ type: Types.ObjectId, default: null, immutable: true })
  _subjectId: Types.ObjectId | null;

  // Set for a repayment alert: only that investor (and Vouchline, and the investee) may see it (R1).
  @Prop({ type: Types.ObjectId, default: null, immutable: true })
  _investorOrganizationId: Types.ObjectId | null;

  @Prop({ type: String, enum: Object.values(AlertSeverity), required: true })
  severity: AlertSeverity;

  @Prop({ type: String, enum: Object.values(AlertStatus), required: true, default: AlertStatus.Open })
  status: AlertStatus;

  // R34: the gap that raised it has closed, but only a person may resolve it (R26).
  @Prop({ type: Boolean, required: true, default: false })
  readyToResolve: boolean;

  // R24: Vouchline only.
  @Prop({ type: Boolean, required: true, immutable: true })
  staffOnly: boolean;

  // What the text is built from. The name of a milestone is copied, so a later rename does not change the history.
  @Prop({ type: String, default: null })
  subjectName: string | null;

  // A calendar date: the due or scheduled date the risk is about.
  @Prop({ type: Date, default: null })
  dueDate: Date | null;

  @Prop({ type: Number, default: null })
  shortfallBasisPoints: number | null;

  // R40: how far the market price is below the projected selling price, in basis points, the price's label
  // (LIVE SOURCE, MANUAL or SIMULATED) and the calendar date it is for.
  @Prop({ type: Number, default: null })
  priceBelowBasisPoints: number | null;

  @Prop({ type: String, default: null })
  priceLabel: string | null;

  @Prop({ type: Date, default: null })
  priceDate: Date | null;

  // Still unpaid on the instalment, in minor units (R23).
  @Prop({ type: Number, default: null })
  unpaidAmount: number | null;

  @Prop({ type: String, enum: Object.values(Currency), default: null })
  currency: Currency | null;

  @Prop({ type: Date, required: true, immutable: true })
  raisedDateTime: Date;

  @Prop({ type: ReportActorSchema, default: null })
  resolvedBy: ReportActor | null;

  @Prop({ type: String, default: null })
  resolutionNote: string | null;
}

export type AlertDocument = HydratedDocument<Alert>;
export const AlertSchema = SchemaFactory.createForClass(Alert);

// R25: one open alert per transaction and risk, and per milestone, instalment or visit where the risk is about one.
AlertSchema.index(
  { _transactionId: 1, riskType: 1, _subjectId: 1 },
  { name: 'one_open_alert', unique: true, partialFilterExpression: { status: AlertStatus.Open } },
);
AlertSchema.index({ _transactionId: 1, status: 1, _id: -1 });
AlertSchema.index({ status: 1, severity: 1, _id: -1 });
