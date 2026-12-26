import { Currency } from '../../money/currency.js';
import { MoneyError } from '../../money/integer-math.js';
import { parseMoney, type Money } from '../../money/money.js';
import { parseVolume, type Volume, type VolumeInputUnit } from '../../money/volume.js';
import { invalidInput } from '../domain-errors.js';

/** Every transaction amount is in naira for now (README: transactions in NGN). */
export const TRANSACTION_CURRENCY = Currency.Ngn;

function refuse(field: string, error: unknown): never {
  if (error instanceof MoneyError) throw invalidInput(`${field}: ${error.message}`);
  throw error;
}

/** Reads a typed naira amount. It must be above zero. Excess decimals are refused, never rounded. */
export function readPositiveMoney(field: string, input: string): Money {
  try {
    const value = parseMoney(input, TRANSACTION_CURRENCY);
    if (value.amount === 0) throw new MoneyError('Enter an amount above zero.');
    return value;
  } catch (error) {
    return refuse(field, error);
  }
}

/** Reads a typed volume in the unit chosen, into whole kilograms. It must be above zero. */
export function readPositiveVolume(field: string, input: string, unit: VolumeInputUnit): Volume {
  try {
    const value = parseVolume(input, unit);
    if (value.quantity === 0) throw new MoneyError('Enter a volume above zero.');
    return value;
  } catch (error) {
    return refuse(field, error);
  }
}

/** Reads a typed volume that may be zero (a count of nothing is still a finding), into whole kilograms. */
export function readVolume(field: string, input: string, unit: VolumeInputUnit): Volume {
  try {
    return parseVolume(input, unit);
  } catch (error) {
    return refuse(field, error);
  }
}
