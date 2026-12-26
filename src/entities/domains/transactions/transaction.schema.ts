import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { Currency } from '../../../money/currency.js';
import { VolumeUnit } from '../../../money/volume.js';
import { Commodity } from '../commodities/commodity.enum.js';
import { TransactionStatus } from './transaction-status.enum.js';

/** The default for R21: a shortfall above 10% raises an alert. */
export const DEFAULT_SHORTFALL_THRESHOLD_BASIS_POINTS = 1000;

/**
 * A trade Vouchline monitors (README sec. 2). It is never deleted, only archived.
 * Totals such as deployed and outstanding are not stored: they are calculated
 * from the positions (R16, R19).
 */
@Schema({ collection: 'transactions', timestamps: true })
export class Transaction {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _investeeOrganizationId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  investeeName: string;

  @Prop({ type: String, required: true, trim: true })
  activity: string;

  @Prop({ type: String, enum: Object.values(Commodity), required: true })
  commodity: Commodity;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC.
  @Prop({ type: Date, required: true })
  startDate: Date;

  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  expectedVolumeQuantity: number;

  @Prop({ type: String, enum: Object.values(VolumeUnit), required: true })
  volumeUnit: VolumeUnit;

  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  procurementPriceAmount: number;

  @Prop({ type: Number, required: true, validate: Number.isSafeInteger, min: 1 })
  projectedSellingPriceAmount: number;

  // One currency for every amount on the transaction (NGN only for now).
  @Prop({ type: String, enum: Object.values(Currency), required: true })
  currency: Currency;

  @Prop({
    type: Number,
    required: true,
    default: DEFAULT_SHORTFALL_THRESHOLD_BASIS_POINTS,
    validate: Number.isSafeInteger,
    min: 0,
    max: 10_000,
  })
  shortfallThresholdBasisPoints: number;

  @Prop({
    type: String,
    enum: Object.values(TransactionStatus),
    required: true,
    default: TransactionStatus.Active,
  })
  status: TransactionStatus;

  /** Set when archived (`null` while live). Archived records are hidden from lists and kept for history. */
  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type TransactionDocument = HydratedDocument<Transaction>;
export const TransactionSchema = SchemaFactory.createForClass(Transaction);

TransactionSchema.index({ _investeeOrganizationId: 1, _id: 1 });
TransactionSchema.index({ status: 1, archivedDateTime: 1, _id: 1 });
