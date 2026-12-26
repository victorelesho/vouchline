import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';
import { RepaymentEntryType } from './repayment-entry-type.enum.js';

/**
 * One line of a position's repayment ledger. Entries are never edited, archived
 * or deleted: a wrong repayment is cancelled by a reversal entry that points to
 * it (R18). What came back is always calculated from these lines (R19).
 */
@Schema({ collection: 'repayment_entries', timestamps: true })
export class RepaymentEntry {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _positionId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(RepaymentEntryType), required: true, immutable: true })
  type: RepaymentEntryType;

  /** Always above zero; the type says whether it adds or cancels. */
  @Prop({ type: Number, required: true, immutable: true, validate: Number.isSafeInteger, min: 1 })
  amount: number;

  @Prop({ type: String, enum: Object.values(Currency), required: true, immutable: true })
  currency: Currency;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC. For a reversal, the day it was entered.
  @Prop({ type: Date, required: true, immutable: true })
  repaymentDate: Date;

  /** For a reversal: the repayment it cancels. Null for a repayment. */
  @Prop({ type: Types.ObjectId, default: null, immutable: true })
  _reversesRepaymentId: Types.ObjectId | null;

  /** For a reversal: why. Null for a repayment. */
  @Prop({ type: String, default: null, immutable: true })
  reason: string | null;
}

export type RepaymentEntryDocument = HydratedDocument<RepaymentEntry>;
export const RepaymentEntrySchema = SchemaFactory.createForClass(RepaymentEntry);

RepaymentEntrySchema.index({ _positionId: 1, repaymentDate: 1, _id: 1 });
RepaymentEntrySchema.index({ _transactionId: 1 });
// A repayment can be reversed once; the database settles two requests that try at the same time.
RepaymentEntrySchema.index(
  { _reversesRepaymentId: 1 },
  { name: 'one_reversal_per_repayment', unique: true, partialFilterExpression: { type: RepaymentEntryType.Reversal } },
);
