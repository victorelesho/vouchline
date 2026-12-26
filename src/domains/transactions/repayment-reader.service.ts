import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { ClientSession } from '../../database/transaction.service.js';
import { RepaymentEntryType } from '../../entities/domains/repayments/repayment-entry-type.enum.js';
import {
  RepaymentEntry,
  type RepaymentEntryDocument,
} from '../../entities/domains/repayments/repayment-entry.schema.js';
import {
  toRepaymentEntryViews,
  type RepaymentEntryLean,
  type RepaymentEntryView,
} from './repayment-views.js';

/**
 * What has come back on positions, calculated from the repayment ledger every
 * time (R16, R19): repayments minus reversals. Nothing is stored as a total.
 */
@Injectable()
export class RepaymentReader {
  constructor(@InjectModel(RepaymentEntry.name) private readonly entries: Model<RepaymentEntryDocument>) {}

  /** Net repaid amount per position id, in minor units. A position with no entries is absent (zero). */
  async repaidByPosition(
    positionIds: readonly Types.ObjectId[],
    session?: ClientSession,
  ): Promise<Map<string, number>> {
    const rows = await this.entries
      .aggregate<{ _id: Types.ObjectId; repaid: number }>([
        { $match: { _positionId: { $in: [...positionIds] } } },
        {
          $group: {
            _id: '$_positionId',
            repaid: {
              $sum: { $cond: [{ $eq: ['$type', RepaymentEntryType.Repayment] }, '$amount', { $multiply: ['$amount', -1] }] },
            },
          },
        },
      ])
      .session(session ?? null);
    return new Map(rows.map((row) => [row._id.toHexString(), row.repaid]));
  }

  /** The ledger lines of the given positions, grouped by position id, in the order they were entered. */
  async ledgerOf(positionIds: readonly Types.ObjectId[]): Promise<Map<string, RepaymentEntryView[]>> {
    const found = await this.entries
      .find({ _positionId: { $in: [...positionIds] } })
      .sort({ _id: 1 })
      .lean<RepaymentEntryLean[]>();
    const byPosition = new Map<string, RepaymentEntryLean[]>();
    for (const entry of found) {
      const key = entry._positionId.toHexString();
      const list = byPosition.get(key);
      if (list) list.push(entry);
      else byPosition.set(key, [entry]);
    }
    return new Map([...byPosition].map(([key, list]) => [key, toRepaymentEntryViews(list)]));
  }

  /** True when money has moved on the position or transaction: its capital is locked and it cannot be archived. */
  async hasEntries(
    scope: { _positionId: Types.ObjectId } | { _transactionId: Types.ObjectId },
    session?: ClientSession,
  ): Promise<boolean> {
    return (await this.entries.exists(scope).session(session ?? null)) !== null;
  }
}
