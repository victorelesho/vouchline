import type { Model, Types } from 'mongoose';
import type { ClientSession } from '../../../database/transaction.service.js';
import { TransactionStatus } from '../../../entities/domains/transactions/transaction-status.enum.js';
import type { TransactionDocument } from '../../../entities/domains/transactions/transaction.schema.js';
import { invalidState } from '../../domain-errors.js';

/**
 * Touches the transaction inside the caller's database transaction, so a report change and closing or
 * archiving the transaction at the same moment cannot both succeed (R36: a closed transaction is
 * read-only). The database serializes the two and retries the loser, which then sees the new state.
 */
export async function touchOpenTransaction(
  transactions: Model<TransactionDocument>,
  transactionId: Types.ObjectId,
  now: Date,
  session: ClientSession,
): Promise<void> {
  const touched = await transactions.updateOne(
    { _id: transactionId, status: TransactionStatus.Active, archivedDateTime: null },
    { $set: { updatedAt: now } },
    { session },
  );
  if (touched.matchedCount === 0) throw invalidState('This transaction is closed or archived.');
}
