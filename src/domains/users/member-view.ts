import type { Types } from 'mongoose';
import type { User } from '../../entities/domains/users/user.schema.js';

/** A user as read from the database without Mongoose wrapping. */
export type UserLean = User & { _id: Types.ObjectId; createdAt: Date };

/** A person as the owner's screens see them. Never includes anything secret. */
export interface MemberView {
  _id: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  status: string;
  isOwner: boolean;
  _organizationId: string;
  roleCode?: string;
  roleName?: string;
}

export function toMemberView(
  user: Pick<
    UserLean,
    | '_id'
    | 'firstName'
    | 'middleName'
    | 'lastName'
    | 'email'
    | 'phoneNumber'
    | 'status'
    | 'isOwner'
    | '_organizationId'
  >,
  role?: { code: string; name: string },
): MemberView {
  return {
    _id: user._id.toHexString(),
    firstName: user.firstName,
    ...(user.middleName ? { middleName: user.middleName } : {}),
    lastName: user.lastName,
    email: user.email,
    phoneNumber: user.phoneNumber,
    status: user.status,
    isOwner: user.isOwner,
    _organizationId: user._organizationId.toHexString(),
    ...(role ? { roleCode: role.code, roleName: role.name } : {}),
  };
}
