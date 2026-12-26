import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';

/**
 * One investor's stake in one transaction (R15). Repayments are separate
 * records; what is outstanding is calculated, never stored (R16, R19).
 */
@Schema({ collection: 'transaction_positions', timestamps: true })
export class Position {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _investorOrganizationId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  investorName: string;

  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  capitalAmount: number;

  @Prop({ type: String, enum: Object.values(Currency), required: true })
  currency: Currency;

  /** Set when archived; `null` while live. */
  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type PositionDocument = HydratedDocument<Position>;
export const PositionSchema = SchemaFactory.createForClass(Position);

// An investor holds one live position per transaction. An archived one does not count,
// so the investor can be added again.
PositionSchema.index(
  { _transactionId: 1, _investorOrganizationId: 1 },
  { unique: true, partialFilterExpression: { archivedDateTime: { $type: 'null' } } },
);
PositionSchema.index({ _investorOrganizationId: 1, _transactionId: 1 });
