import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';
import { Commodity } from '../commodities/commodity.enum.js';

/**
 * What a second source reports for a commodity, kept beside the price Vouchline uses so the two can be compared
 * (README sec. 5). It is never read for margins, exposure or alerts: those use the one price in `commodity_prices`.
 * One document per commodity and source; a failed refresh keeps the last good value and records the failure.
 */
@Schema({ collection: 'commodity_reference_prices', timestamps: true })
export class CommodityReferencePrice {
  @Prop({ type: String, enum: Object.values(Commodity), required: true, immutable: true })
  commodity: Commodity;

  @Prop({ type: String, required: true, trim: true, immutable: true })
  sourceName: string;

  // Minor units of `currency` per tonne. Never zero (R30).
  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  amount: number;

  @Prop({ type: String, enum: Object.values(Currency), required: true })
  currency: Currency;

  @Prop({ type: String, required: true, trim: true })
  basis: string;

  // A calendar date: the first day of the month the price is for.
  @Prop({ type: Date, required: true })
  observedDate: Date;

  @Prop({ type: Date, required: true })
  updatedDateTime: Date;

  @Prop({ type: Date, default: null })
  refreshFailedDateTime: Date | null;
}

export type CommodityReferencePriceDocument = HydratedDocument<CommodityReferencePrice>;
export const CommodityReferencePriceSchema = SchemaFactory.createForClass(CommodityReferencePrice);

CommodityReferencePriceSchema.index({ commodity: 1, sourceName: 1 }, { unique: true });
