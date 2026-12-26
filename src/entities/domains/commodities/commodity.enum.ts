/**
 * The commodities a transaction can be linked to (README R28). A fixed list in
 * code: adding one is a code change and must not change the transaction flow.
 */
export enum Commodity {
  Sesame = 'SESAME',
  Soybeans = 'SOYBEANS',
  LithiumOre = 'LITHIUM_ORE',
}
