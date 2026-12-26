import type { Types } from 'mongoose';

export interface IAgreement {
  _id: Types.ObjectId;
  _transactionId: Types.ObjectId;
  _investorOrganizationId: Types.ObjectId;
  /** Copied from the transaction; never changes. */
  _investeeOrganizationId: Types.ObjectId;
  /** The contract's own reference, as the parties know it. */
  reference: string;
  /** A calendar date: 00:00:00.000Z. */
  startDate: Date;
  /** `null` while live (R4: only the Vouchline owner can archive a wrong record). */
  archivedDateTime: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
