/** ISO 4217 codes the app accepts. Transactions are in NGN; prices stay in their source currency. */
export enum Currency {
  Ngn = 'NGN',
  Usd = 'USD',
}

/**
 * How many digits follow the decimal point in each currency: the exponent of
 * its minor unit. Never a hard-coded x100 (CLAUDE.md sec. 5.9).
 */
export const CURRENCY_EXPONENT: Readonly<Record<Currency, number>> = {
  [Currency.Ngn]: 2,
  [Currency.Usd]: 2,
};

export function isCurrency(value: unknown): value is Currency {
  return typeof value === 'string' && Object.values(Currency).includes(value as Currency);
}
