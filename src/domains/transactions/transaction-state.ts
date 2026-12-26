import { TransactionStatus } from '../../entities/domains/transactions/transaction-status.enum.js';
import { invalidState } from '../domain-errors.js';
import type { TransactionLean } from './transaction-views.js';

/** An archived transaction is hidden, and a closed one is read-only (R36): neither can be changed. */
export function assertOpen(transaction: TransactionLean): void {
  if (transaction.archivedDateTime) throw invalidState('This transaction is archived.');
  if (transaction.status === TransactionStatus.Closed) throw invalidState('A closed transaction is read-only.');
}
