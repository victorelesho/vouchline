/** R9: what a finding rests on. */
export enum FindingBasis {
  /** Seen by Vouchline. */
  Observed = 'OBSERVED',
  /** Shown by a third-party document. */
  Documented = 'DOCUMENTED',
  /** Said by the investee. Shown as unconfirmed and never changes a verified metric (R10). */
  Stated = 'STATED',
}
