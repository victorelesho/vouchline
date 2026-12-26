import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';
import { Commodity } from '../commodities/commodity.enum.js';
import { ReportActor, ReportActorSchema } from '../reports/monitoring-report.schema.js';
import { PriceKind } from './price-kind.enum.js';

/**
 * The latest good price of one commodity (README R28 to R31): per tonne, in the currency the source quotes it
 * in. A failed refresh never overwrites it, so the last good price can still be shown, marked outdated (R30).
 * A commodity with no document has no price: "Unavailable". A benchmark is not a contract or local price (R31).
 */
@Schema({ collection: 'commodity_prices', timestamps: true })
export class CommodityPrice {
  @Prop({ type: String, enum: Object.values(Commodity), required: true, immutable: true })
  commodity: Commodity;

  @Prop({ type: String, enum: Object.values(PriceKind), required: true })
  kind: PriceKind;

  // Minor units of `currency` per tonne. Never zero (R30).
  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  amount: number;

  @Prop({ type: String, enum: Object.values(Currency), required: true })
  currency: Currency;

  // What the price measures, in words: "Monthly average", "Set by Vouchline".
  @Prop({ type: String, required: true, trim: true })
  basis: string;

  @Prop({ type: String, required: true, trim: true })
  sourceName: string;

  // A calendar date (CLAUDE.md sec. 5.8): the first day of the month a monthly price is for. Null for a price with no period.
  @Prop({ type: Date, default: null })
  observedDate: Date | null;

  // When the price was fetched or set.
  @Prop({ type: Date, required: true })
  updatedDateTime: Date;

  // When the latest refresh failed. A failure after `updatedDateTime` means the price could not be renewed (R30).
  @Prop({ type: Date, default: null })
  refreshFailedDateTime: Date | null;

  // Who set a manual or simulated price.
  @Prop({ type: ReportActorSchema, default: null })
  setBy: ReportActor | null;
}

export type CommodityPriceDocument = HydratedDocument<CommodityPrice>;
export const CommodityPriceSchema = SchemaFactory.createForClass(CommodityPrice);

CommodityPriceSchema.index({ commodity: 1 }, { unique: true });
