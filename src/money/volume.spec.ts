import { describe, expect, it } from 'vitest';
import { Currency } from './currency.js';
import { MoneyError } from './integer-math.js';
import { money } from './money.js';
import {
  VolumeInputUnit,
  VolumeUnit,
  formatVolumeTonnes,
  parseVolume,
  priceForVolume,
  shortfallBasisPoints,
  volume,
} from './volume.js';

describe('volumes are exact whole kilograms with a unit', () => {
  it('converts tonnes and kilograms to the same stored volume', () => {
    expect(parseVolume('80', VolumeInputUnit.Tonne)).toEqual({ quantity: 80_000, unit: VolumeUnit.Kilogram });
    expect(parseVolume('80000', VolumeInputUnit.Kilogram)).toEqual({ quantity: 80_000, unit: VolumeUnit.Kilogram });
    expect(parseVolume('80.5', VolumeInputUnit.Tonne).quantity).toBe(80_500);
    expect(parseVolume('0.001', VolumeInputUnit.Tonne).quantity).toBe(1);
  });

  it('refuses extra decimals and fractional kilograms instead of rounding', () => {
    expect(() => parseVolume('1.0005', VolumeInputUnit.Tonne)).toThrow(MoneyError);
    expect(() => parseVolume('1.5', VolumeInputUnit.Kilogram)).toThrow(MoneyError);
    expect(() => parseVolume('-1', VolumeInputUnit.Tonne)).toThrow(MoneyError);
    expect(() => parseVolume('1,000', VolumeInputUnit.Tonne)).toThrow(MoneyError);
  });

  it('shows tonnes by shifting the decimal point and dropping needless zeros', () => {
    expect(formatVolumeTonnes(volume(80_000))).toBe('80');
    expect(formatVolumeTonnes(volume(80_500))).toBe('80.5');
    expect(formatVolumeTonnes(volume(250))).toBe('0.25');
    expect(formatVolumeTonnes(volume(1))).toBe('0.001');
    expect(formatVolumeTonnes(volume(0))).toBe('0');
  });
});

describe('R20 procurement shortfall = (expected - verified) / expected', () => {
  it('is 20% (2000 basis points) for Alpha: expected 100 t, verified 80 t', () => {
    expect(shortfallBasisPoints(parseVolume('100', VolumeInputUnit.Tonne), parseVolume('80', VolumeInputUnit.Tonne))).toBe(2000);
  });

  it('rounds once to the nearest basis point', () => {
    // 1 kg of 3 kg expected is missing: 3333.33... basis points.
    expect(shortfallBasisPoints(volume(3), volume(2))).toBe(3333);
    expect(shortfallBasisPoints(volume(3), volume(1))).toBe(6667);
  });

  it('is zero at or above the expected volume and refuses a zero expectation', () => {
    expect(shortfallBasisPoints(volume(100), volume(100))).toBe(0);
    expect(shortfallBasisPoints(volume(100), volume(150))).toBe(0);
    expect(() => shortfallBasisPoints(volume(0), volume(0))).toThrow(MoneyError);
  });
});

describe('estimated margin = (selling price - procurement price) x verified volume', () => {
  it('is NGN 20,000,000 for Alpha on 80 t (README sec. 6)', () => {
    const procurement = money(100_000_000, Currency.Ngn); // NGN 1,000,000 per tonne
    const selling = money(125_000_000, Currency.Ngn); // NGN 1,250,000 per tonne
    const verified = parseVolume('80', VolumeInputUnit.Tonne);
    const margin = priceForVolume(selling, verified).amount - priceForVolume(procurement, verified).amount;
    expect(margin).toBe(2_000_000_000); // NGN 20,000,000 in kobo
  });

  it('rounds the price for a part-tonne volume once, half away from zero', () => {
    // 0.5 t at 1 minor unit per tonne is half a unit: rounds up to 1.
    expect(priceForVolume(money(1, Currency.Ngn), volume(500)).amount).toBe(1);
    expect(priceForVolume(money(1, Currency.Ngn), volume(499)).amount).toBe(0);
  });

  it('throws when the result is not a safe integer', () => {
    expect(() => priceForVolume(money(Number.MAX_SAFE_INTEGER, Currency.Ngn), volume(2_000))).toThrow(MoneyError);
  });
});
