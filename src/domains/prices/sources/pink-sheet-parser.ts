import { Commodity } from '../../../entities/domains/commodities/commodity.enum.js';
import { Currency } from '../../../money/currency.js';
import { readVendorAmount } from '../../../money/vendor-amount.js';
import type { ReportedPrice } from './price-source.js';

export const PINK_SHEET_NAME = 'Monthly Prices';
export const PINK_SHEET_SOURCE_NAME = 'World Bank Pink Sheet';
/** The unit the sheet must give for soybeans. Anything else is refused rather than guessed. */
const USD_PER_TONNE = '($/mt)';
const MONTH = /^(\d{4})M(0[1-9]|1[0-2])$/;
const HEADER_SEARCH_ROWS = 15;

export class PinkSheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PinkSheetError';
  }
}

const text = (cell: unknown): string => (typeof cell === 'string' ? cell.trim() : '');

/** A number cell as decimal text, with no floating-point maths. Empty cells and the sheet's dots for "no data" are null. */
function decimalText(cell: unknown): string | null {
  const raw = typeof cell === 'number' ? String(cell) : text(cell);
  return /^\d+(\.\d+)?$/.test(raw) ? raw : null;
}

/** How many months of history are kept for the chart. */
export const HISTORY_MONTHS = 24;

/**
 * Reads the soybean prices of the last `maxMonths` months from the rows of the Pink Sheet's "Monthly Prices"
 * sheet, oldest first. Months are rows such as `2026M10`; commodities are columns, with their unit on a row
 * under the name. Only a column named "Soybeans" with the unit `($/mt)` is accepted, so a changed layout fails
 * loudly instead of giving a wrong price. A month with no number is left out. The latest month must be a
 * usable price (never zero); an older month that is not is left out. A benchmark is not a contract or local
 * price (R31).
 */
export function parseSoybeanHistory(rows: readonly (readonly unknown[])[], maxMonths = HISTORY_MONTHS): ReportedPrice[] {
  let column = -1;
  let headerRow = -1;
  for (let row = 0; row < Math.min(rows.length, HEADER_SEARCH_ROWS) && column < 0; row += 1) {
    const found = (rows[row] ?? []).findIndex((cell) => text(cell) === 'Soybeans');
    if (found >= 0) {
      column = found;
      headerRow = row;
    }
  }
  if (column < 0) throw new PinkSheetError('The soybean column was not found in the Pink Sheet.');
  const unitRow = rows.slice(headerRow, headerRow + 4).find((row) => text(row?.[column]).replace(/\s/g, '') === USD_PER_TONNE);
  if (!unitRow) throw new PinkSheetError('The soybean column is not in USD per tonne.');

  const months: { year: number; month: number; value: string }[] = [];
  for (const row of rows) {
    const match = MONTH.exec(text(row?.[0]));
    const value = decimalText(row?.[column]);
    if (!match || !value) continue;
    months.push({ year: Number(match[1]), month: Number(match[2]), value });
  }
  if (months.length === 0) throw new PinkSheetError('The Pink Sheet has no soybean price.');
  months.sort((a, b) => a.year - b.year || a.month - b.month);

  const prices: ReportedPrice[] = [];
  const kept = months.slice(-maxMonths);
  kept.forEach((entry, index) => {
    let amount: number;
    try {
      amount = readVendorAmount(entry.value, Currency.Usd).amount;
    } catch (error) {
      if (index === kept.length - 1) throw error;
      return;
    }
    prices.push({
      commodity: Commodity.Soybeans,
      amount,
      currency: Currency.Usd,
      observedDate: new Date(Date.UTC(entry.year, entry.month - 1, 1)),
      basis: 'Monthly average, USD per metric tonne',
      sourceName: PINK_SHEET_SOURCE_NAME,
    });
  });
  return prices;
}

/** The latest soybean price: the last month of the history. */
export function parseSoybeanPrice(rows: readonly (readonly unknown[])[]): ReportedPrice {
  return parseSoybeanHistory(rows, 1)[0]!;
}
