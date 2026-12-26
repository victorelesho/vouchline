import type { Types } from 'mongoose';
import type { RepaymentEntry } from '../../entities/domains/repayments/repayment-entry.schema.js';
import { money, type Money } from '../../money/money.js';

export type RepaymentEntryLean = RepaymentEntry & { _id: Types.ObjectId; createdAt: Date };

export interface RepaymentEntryView {
  _id: string;
  type: string;
  amount: Money;
  repaymentDate: Date;
  /** For a reversal: the repayment it cancels. */
  _reversesRepaymentId: string | null;
  /** For a reversal: why it was entered (R18). */
  reason: string | null;
  /** For a repayment: whether a reversal has cancelled it. */
  reversed: boolean;
}

/** The ledger of one position, in the order the entries were made. */
export function toRepaymentEntryViews(entries: readonly RepaymentEntryLean[]): RepaymentEntryView[] {
  const reversed = new Set(entries.map((entry) => entry._reversesRepaymentId?.toHexString()).filter(Boolean));
  return entries.map((entry) => ({
    _id: entry._id.toHexString(),
    type: entry.type,
    amount: money(entry.amount, entry.currency),
    repaymentDate: entry.repaymentDate,
    _reversesRepaymentId: entry._reversesRepaymentId?.toHexString() ?? null,
    reason: entry.reason,
    reversed: reversed.has(entry._id.toHexString()),
  }));
}
