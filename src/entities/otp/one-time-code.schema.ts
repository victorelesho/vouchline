import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { OneTimeCodePurpose } from './one-time-code-purpose.enum.js';

@Schema({ collection: 'one_time_codes', timestamps: true })
export class OneTimeCode {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _userId: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(OneTimeCodePurpose),
    required: true,
    immutable: true,
  })
  purpose: OneTimeCodePurpose;

  // Never returned unless asked for; the plain code is never stored anywhere.
  @Prop({ type: String, required: true, immutable: true, select: false })
  codeHash: string;

  @Prop({ type: Date, required: true, immutable: true })
  expiresDateTime: Date;

  @Prop({ type: Number, required: true, default: 0 })
  attemptCount: number;

  @Prop({ type: Boolean, required: true, default: true })
  isActive: boolean;

  @Prop({ type: Date })
  consumedDateTime?: Date;

  @Prop({ type: Date })
  cancelledDateTime?: Date;
}

export type OneTimeCodeDocument = HydratedDocument<OneTimeCode>;
export const OneTimeCodeSchema = SchemaFactory.createForClass(OneTimeCode);

// A user has at most one live code per purpose: a new code replaces the old one
// (R45, R52), and the database refuses two live codes even if two requests race.
OneTimeCodeSchema.index(
  { _userId: 1, purpose: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);
