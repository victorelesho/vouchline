/** What a typed search looks through on a transaction list: the investee, the activity and the commodity. */
export const SEARCH_FIELDS = ['investeeName', 'activity', 'commodity'];

/** The columns a transaction list can be sorted by: the name the client sends, and the stored field. */
export const TRANSACTION_SORTS: Record<string, string> = {
  start: 'startDate',
  investee: 'investeeName',
  activity: 'activity',
  commodity: 'commodity',
  status: 'status',
};
