import type { Types } from 'mongoose';
import type { OneTimeCodePurpose } from './one-time-code-purpose.enum.js';

export interface IOneTimeCode {
  _id: Types.ObjectId;
  _userId: Types.ObjectId;
  purpose: OneTimeCodePurpose;
  /** Argon2id hash of the code. The code itself is never stored. */
  codeHash: string;
  expiresDateTime: Date;
  /** Guesses made so far, wrong or right. */
  attemptCount: number;
  /** True until the code is used, replaced or cancelled. */
  isActive: boolean;
  consumedDateTime?: Date;
  cancelledDateTime?: Date;
  createdAt: Date;
  updatedAt: Date;
}
