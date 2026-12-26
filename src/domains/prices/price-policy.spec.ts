import { describe, expect, it } from 'vitest';
import { PriceKind } from '../../entities/domains/prices/price-kind.enum.js';
import { PriceStatus, expectedMonthlyPeriod, statusOfPrice, statusOfRate } from './price-policy.js';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const at = (iso: string) => new Date(iso);

describe('README sec. 5: monthly data is outdated only when a newer month should have been published', () => {
  it.each([
    ['2026-12-26', '2026-11-01'],
    ['2026-12-06', '2026-11-01'],
    ['2026-12-05', '2026-10-01'],
    ['2026-12-01', '2026-10-01'],
    ['2027-01-03', '2026-11-01'],
    ['2027-01-20', '2026-12-01'],
  ])('on %s the expected month is %s', (today, expected) => {
    expect(expectedMonthlyPeriod(day(today)).toISOString()).toBe(`${expected}T00:00:00.000Z`);
  });

  const live = { kind: PriceKind.LiveSource, updatedDateTime: at('2026-12-02T05:30:00.000Z'), refreshFailedDateTime: null };

  it('is current for the expected month and for a newer one', () => {
    expect(statusOfPrice({ ...live, observedDate: day('2026-11-01') }, day('2026-12-26'))).toBe(PriceStatus.Current);
    expect(statusOfPrice({ ...live, observedDate: day('2026-12-01') }, day('2026-12-26'))).toBe(PriceStatus.Current);
  });

  it('is still current in the first days of a month, before the new month is due', () => {
    expect(statusOfPrice({ ...live, observedDate: day('2026-10-01') }, day('2026-12-03'))).toBe(PriceStatus.Current);
  });

  it('is outdated once the expected month is missing', () => {
    expect(statusOfPrice({ ...live, observedDate: day('2026-10-01') }, day('2026-12-26'))).toBe(PriceStatus.Outdated);
  });

  it('R30: a refresh that failed after the price was set marks the last good price outdated', () => {
    const failed = { ...live, observedDate: day('2026-11-01'), refreshFailedDateTime: at('2026-12-03T05:30:00.000Z') };
    expect(statusOfPrice(failed, day('2026-12-26'))).toBe(PriceStatus.Outdated);
    // A later good refresh makes it current again.
    expect(statusOfPrice({ ...failed, updatedDateTime: at('2026-12-04T05:30:00.000Z') }, day('2026-12-26'))).toBe(PriceStatus.Current);
  });

  it('a manual or simulated price is never outdated: a person set it', () => {
    expect(statusOfPrice({ kind: PriceKind.Manual, observedDate: null, updatedDateTime: at('2020-01-01T00:00:00.000Z'), refreshFailedDateTime: null }, day('2026-12-26'))).toBe(PriceStatus.Current);
  });
});

describe('the daily exchange rate', () => {
  const rate = { sourceUpdatedDateTime: at('2026-12-26T00:02:31.000Z'), fetchedDateTime: at('2026-12-26T05:30:00.000Z'), refreshFailedDateTime: null };

  it('is current for two days and outdated after that', () => {
    expect(statusOfRate(rate, at('2026-12-27T12:00:00.000Z'))).toBe(PriceStatus.Current);
    expect(statusOfRate(rate, at('2026-12-28T00:02:32.000Z'))).toBe(PriceStatus.Outdated);
  });

  it('is outdated when the latest refresh failed', () => {
    expect(statusOfRate({ ...rate, refreshFailedDateTime: at('2026-12-26T06:00:00.000Z') }, at('2026-12-26T07:00:00.000Z'))).toBe(PriceStatus.Outdated);
  });
});
