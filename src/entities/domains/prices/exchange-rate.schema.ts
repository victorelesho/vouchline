import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';

/**
 * The latest good rate from one currency to another (README sec. 5): an integer ratio, with the source and the
 * time. A failed refresh leaves it in place and records the failure, so it can be shown as outdated.
 */
@Schema({ collection: 'exchange_rates', timestamps: true })
export class ExchangeRate {
  @Prop({ type: String, enum: Object.values(Currency), required: true, immutable: true })
  from: Currency;

  @Prop({ type: String, enum: Object.values(Currency), required: true, immutable: true })
  to: Currency;

  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  numerator: number;

  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  denominator: number;

  // The rate exactly as the source wrote it, for showing.
  @Prop({ type: String, required: true })
  rateText: string;

  @Prop({ type: String, required: true })
  sourceName: string;

  // When the source says the rate was set.
  @Prop({ type: Date, required: true })
  sourceUpdatedDateTime: Date;

  // When we fetched it.
  @Prop({ type: Date, required: true })
  fetchedDateTime: Date;

  @Prop({ type: Date, default: null })
  refreshFailedDateTime: Date | null;
}

export type ExchangeRateDocument = HydratedDocument<ExchangeRate>;
export const ExchangeRateSchema = SchemaFactory.createForClass(ExchangeRate);

ExchangeRateSchema.index({ from: 1, to: 1 }, { unique: true });
