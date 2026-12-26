import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';

/**
 * An amount one investor position is due to receive back on a date (R23). It
 * belongs to a position, so each investor's schedule stays private (R1). Whether
 * it has been paid is calculated from the position's repayments, never stored
 * (R19). Archived, never deleted.
 */
@Schema({ collection: 'repayment_instalments', timestamps: true })
export class Instalment {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _positionId: Types.ObjectId;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC.
  @Prop({ type: Date, required: true })
  dueDate: Date;

  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  amount: number;

  @Prop({ type: String, enum: Object.values(Currency), required: true })
  currency: Currency;

  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type InstalmentDocument = HydratedDocument<Instalment>;
export const InstalmentSchema = SchemaFactory.createForClass(Instalment);

InstalmentSchema.index({ _positionId: 1, dueDate: 1, _id: 1 });
InstalmentSchema.index({ _transactionId: 1, _positionId: 1 });
