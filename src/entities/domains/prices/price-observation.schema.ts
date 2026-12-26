import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';
import { Commodity } from '../commodities/commodity.enum.js';
import { PriceKind } from './price-kind.enum.js';

/**
 * One point of a commodity's price history, for the chart (README sec. 5). A live monthly price is one point per
 * month; a price set by hand is one point per day (the last one that day). The point is written again with the
 * same values when a refresh repeats, so it is never duplicated. History is never read for alerts or margins.
 */
@Schema({ collection: 'price_observations', timestamps: true })
export class PriceObservation {
  @Prop({ type: String, enum: Object.values(Commodity), required: true, immutable: true })
  commodity: Commodity;

  @Prop({ type: String, enum: Object.values(PriceKind), required: true, immutable: true })
  kind: PriceKind;

  // A calendar date: the first day of the month for a monthly price, the day it was set for a manual one.
  @Prop({ type: Date, required: true, immutable: true })
  observedDate: Date;

  // Minor units of `currency` per tonne. Never zero (R30).
  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  amount: number;

  @Prop({ type: String, enum: Object.values(Currency), required: true })
  currency: Currency;

  @Prop({ type: String, required: true, trim: true })
  sourceName: string;
}

export type PriceObservationDocument = HydratedDocument<PriceObservation>;
export const PriceObservationSchema = SchemaFactory.createForClass(PriceObservation);

PriceObservationSchema.index({ commodity: 1, kind: 1, observedDate: 1 }, { unique: true });
PriceObservationSchema.index({ commodity: 1, observedDate: -1 });
