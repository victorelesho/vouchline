/** R36: a transaction is active until Vouchline closes it. A closed transaction is read-only. */
export enum TransactionStatus {
  Active = 'ACTIVE',
  Closed = 'CLOSED',
}
