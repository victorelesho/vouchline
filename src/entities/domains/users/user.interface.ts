import type { Types } from 'mongoose';
import type { UserStatus } from './user-status.enum.js';

export interface IUser {
  _id: Types.ObjectId;
  firstName: string;
  middleName?: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  _organizationId: Types.ObjectId;
  /** Staff only. Investor and investee users have no role. */
  _roleId?: Types.ObjectId;
  /** The organization's single owner account. */
  isOwner: boolean;
  status: UserStatus;
  passwordChangedDateTime?: Date;
  createdAt: Date;
  updatedAt: Date;
}
