import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { UserStatus } from './user-status.enum.js';

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ type: String, required: true, trim: true })
  firstName: string;

  @Prop({ type: String, trim: true })
  middleName?: string;

  @Prop({ type: String, required: true, trim: true })
  lastName: string;

  // Unique, compared in lower case (R43).
  @Prop({ type: String, required: true, trim: true, lowercase: true })
  email: string;

  // Stored on the profile only; no SMS or calls are sent (README sec. 7).
  @Prop({ type: String, required: true, trim: true })
  phoneNumber: string;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _organizationId: Types.ObjectId;

  @Prop({ type: Types.ObjectId })
  _roleId?: Types.ObjectId;

  @Prop({ type: Boolean, required: true, default: false, immutable: true })
  isOwner: boolean;

  @Prop({
    type: String,
    enum: Object.values(UserStatus),
    required: true,
    default: UserStatus.Invited,
  })
  status: UserStatus;

  // Never returned by a query unless asked for with `.select('+passwordHash')`.
  @Prop({ type: String, select: false })
  passwordHash?: string;

  @Prop({ type: Date })
  passwordChangedDateTime?: Date;
}

export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index({ email: 1 }, { unique: true });
// Each organization has exactly one owner account (README sec. 7, R56).
UserSchema.index(
  { _organizationId: 1 },
  { unique: true, partialFilterExpression: { isOwner: true } },
);
UserSchema.index({ _organizationId: 1, status: 1 });
