import type { Types } from 'mongoose';
import type { ActivityAction } from './activity-action.enum.js';

export interface IActivityRecord {
  _id: Types.ObjectId;
  /** Who did it. */
  _userId: Types.ObjectId;
  /** The organization of the person who did it. */
  _organizationId: Types.ObjectId;
  action: ActivityAction;
  /** The person the action was done to, when it was done to someone. */
  _targetUserId?: Types.ObjectId;
  /** The organization the action was done to, when it was done to one. */
  _targetOrganizationId?: Types.ObjectId;
  /** The transaction the action belongs to, when it does. */
  _targetTransactionId?: Types.ObjectId;
  occurredDateTime: Date;
  createdAt: Date;
}
