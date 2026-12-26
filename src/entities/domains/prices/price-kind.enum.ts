/** Where a price comes from, shown wherever the price appears (README R29). */
export enum PriceKind {
  LiveSource = 'LIVE_SOURCE',
  Manual = 'MANUAL',
  Simulated = 'SIMULATED',
}

/** Words for the label people see. */
export const PRICE_KIND_LABEL: Readonly<Record<PriceKind, string>> = {
  [PriceKind.LiveSource]: 'LIVE SOURCE',
  [PriceKind.Manual]: 'MANUAL',
  [PriceKind.Simulated]: 'SIMULATED',
};
