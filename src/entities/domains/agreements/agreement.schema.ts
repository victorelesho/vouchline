import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';

/**
 * The investment agreement that gives an investor read access to one
 * transaction's records (R4). There is no end date and no way for the investor
 * or investee to end it: access stays while obligations are in effect and the
 * investor keeps read access to the history afterwards. Only the Vouchline
 * owner can archive one that was entered by mistake. The signed document is
 * added with file storage.
 */
@Schema({ collection: 'access_agreements', timestamps: true })
export class Agreement {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _investorOrganizationId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _investeeOrganizationId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  reference: string;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC.
  @Prop({ type: Date, required: true })
  startDate: Date;

  /** Set when archived; `null` while live. */
  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type AgreementDocument = HydratedDocument<Agreement>;
export const AgreementSchema = SchemaFactory.createForClass(Agreement);

const LIVE = { archivedDateTime: { $type: 'null' } };

// One live agreement per investor per transaction.
AgreementSchema.index(
  { _transactionId: 1, _investorOrganizationId: 1 },
  { unique: true, partialFilterExpression: LIVE },
);
// An investor's references are unique among its live agreements, ignoring case.
AgreementSchema.index(
  { _investorOrganizationId: 1, reference: 1 },
  { unique: true, partialFilterExpression: LIVE, collation: { locale: 'en', strength: 2 } },
);
AgreementSchema.index({ _investeeOrganizationId: 1, _transactionId: 1 });
