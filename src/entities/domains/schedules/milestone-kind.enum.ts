/**
 * What a milestone is about. Procurement and sale are the two the risk rules
 * refer to (R20, R22), so a transaction has at most one live milestone of each.
 */
export enum MilestoneKind {
  Procurement = 'PROCUREMENT',
  Sale = 'SALE',
  Other = 'OTHER',
}
