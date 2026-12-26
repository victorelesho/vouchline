import { describe, expect, it } from 'vitest';
import { PinkSheetError, parseSoybeanHistory, parseSoybeanPrice } from './pink-sheet-parser.js';

/** The layout of the Pink Sheet's "Monthly Prices" sheet: titles, a name row, a unit row, then one row per month. */
const sheet = (rows: unknown[][]): unknown[][] => [
  ['World Bank Commodity Price Data (The Pink Sheet)'],
  [],
  ['Updated on December 02, 2026'],
  [],
  ['', 'Crude oil, average', 'Soybeans', 'Maize'],
  ['', '($/bbl)', '($/mt)', '($/mt)'],
  ...rows,
];

describe('R28, R30, R31: reading the soybean benchmark from the Pink Sheet', () => {
  it('takes the latest month that has a price, and gives USD cents per tonne for the first of that month', () => {
    const price = parseSoybeanPrice(sheet([['2026M08', 70, 512.4, 200], ['2026M09', 71, 523.456, 201], ['2026M10', 72, '..', 202]]));
    expect(price).toMatchObject({ commodity: 'SOYBEANS', amount: 52_346, currency: 'USD', sourceName: 'World Bank Pink Sheet' });
    expect(price.observedDate.toISOString()).toBe('2026-09-01T00:00:00.000Z');
  });

  it('compares months by number, not by position', () => {
    const price = parseSoybeanPrice(sheet([['2026M11', 1, 600, 1], ['2025M12', 1, 400, 1], ['2026M02', 1, 450, 1]]));
    expect(price.observedDate.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(price.amount).toBe(60_000);
  });

  it('refuses a sheet whose soybean column is missing, has another unit, or has no price', () => {
    expect(() => parseSoybeanPrice([['', 'Maize'], ['', '($/mt)'], ['2026M01', 5]])).toThrow(PinkSheetError);
    expect(() => parseSoybeanPrice([['', 'Soybeans'], ['', '($/kg)'], ['2026M01', 5]])).toThrow(/USD per tonne/);
    expect(() => parseSoybeanPrice(sheet([['2026M01', 1, '..', 1]]))).toThrow(/no soybean price/);
  });

  it('never accepts a zero price', () => {
    expect(() => parseSoybeanPrice(sheet([['2026M01', 1, 0, 1]]))).toThrow();
  });
});

describe('the history behind the price chart', () => {
  const months = (count: number) => Array.from({ length: count }, (_, index) => [`${2020 + Math.floor(index / 12)}M${String((index % 12) + 1).padStart(2, '0')}`, 1, 400 + index, 1]);

  it('gives the last months oldest first, and no more than asked for', () => {
    const history = parseSoybeanHistory(sheet(months(40)), 24);
    expect(history).toHaveLength(24);
    expect(history[0]!.observedDate.toISOString()).toBe('2021-05-01T00:00:00.000Z');
    expect(history.at(-1)!.observedDate.toISOString()).toBe('2023-04-01T00:00:00.000Z');
    expect(history.map((point) => point.observedDate.getTime())).toEqual([...history.map((point) => point.observedDate.getTime())].sort((a, b) => a - b));
  });

  it('leaves out months with no number, and an older month that is not a usable price, but never the latest', () => {
    expect(parseSoybeanHistory(sheet([['2026M01', 1, 500, 1], ['2026M02', 1, '..', 1], ['2026M03', 1, 0, 1], ['2026M04', 1, 510, 1]]))).toHaveLength(2);
    expect(() => parseSoybeanHistory(sheet([['2026M01', 1, 500, 1], ['2026M02', 1, 0, 1]]))).toThrow();
  });
});
