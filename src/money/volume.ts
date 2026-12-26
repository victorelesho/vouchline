import {
  MoneyError,
  divideRounded,
  isSafeWholeNumber,
  readCanonicalDecimal,
  toSafeInteger,
} from './integer-math.js';
import type { Money } from './money.js';

/** The one unit volumes are stored in. */
export enum VolumeUnit {
  Kilogram = 'KILOGRAM',
}

/** Units a person may type a volume in. Every entry is converted to kilograms before it is stored. */
export enum VolumeInputUnit {
  Tonne = 'TONNE',
  Kilogram = 'KILOGRAM',
}

/** A volume is an exact whole number of kilograms with its unit beside it. */
export interface Volume {
  quantity: number;
  unit: VolumeUnit;
}

const KILOGRAMS_PER_TONNE = 1000n;
const TONNE_DECIMALS = 3;
const BASIS_POINTS = 10_000n;

export function volume(quantity: number): Volume {
  if (!isSafeWholeNumber(quantity) || quantity < 0) throw new MoneyError('A volume must be a whole number of kilograms.');
  return { quantity, unit: VolumeUnit.Kilogram };
}

/** Reads a typed volume (`"80.5"` tonnes, or `"80500"` kilograms) into exact kilograms. Excess decimals are refused. */
export function parseVolume(input: string, inputUnit: VolumeInputUnit): Volume {
  if (inputUnit === VolumeInputUnit.Kilogram) {
    const { whole } = readCanonicalDecimal(input, 0);
    return volume(toSafeInteger(BigInt(whole)));
  }
  const { whole, fraction } = readCanonicalDecimal(input, TONNE_DECIMALS);
  const kilograms = BigInt(whole) * KILOGRAMS_PER_TONNE + BigInt(fraction.padEnd(TONNE_DECIMALS, '0') || '0');
  return volume(toSafeInteger(kilograms));
}

/** The volume in tonnes as text, shifting the decimal point and dropping needless zeros: 80000 gives `"80"`. */
export function formatVolumeTonnes(value: Volume): string {
  const digits = String(value.quantity).padStart(TONNE_DECIMALS + 1, '0');
  const whole = digits.slice(0, -TONNE_DECIMALS);
  const fraction = digits.slice(-TONNE_DECIMALS).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/**
 * The procurement shortfall as basis points (R20): (expected - verified) / expected.
 * A volume at or above expectation is no shortfall and gives 0. Rounds once,
 * half away from zero.
 */
export function shortfallBasisPoints(expected: Volume, verified: Volume): number {
  if (expected.quantity === 0) throw new MoneyError('An expected volume of zero has no shortfall.');
  if (verified.quantity >= expected.quantity) return 0;
  const gap = BigInt(expected.quantity - verified.quantity);
  return toSafeInteger(divideRounded(gap * BASIS_POINTS, BigInt(expected.quantity)));
}

/**
 * A price per tonne times a volume, as money: price x kilograms / 1000, rounded
 * once. Used for margins and price exposure (README sec. 5).
 */
export function priceForVolume(pricePerTonne: Money, value: Volume): Money {
  const product = BigInt(pricePerTonne.amount) * BigInt(value.quantity);
  return { amount: toSafeInteger(divideRounded(product, KILOGRAMS_PER_TONNE)), currency: pricePerTonne.currency };
}
