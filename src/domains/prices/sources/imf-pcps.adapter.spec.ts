import { describe, expect, it } from 'vitest';
import { ImfPcpsError, ImfPcpsSoybeanSource, parseLatestSoybeanPrice } from './imf-pcps.adapter.js';

const answer = (value: string | number | null, period = '2026-M11') => ({
  dataSets: [{ series: { '0:0:0:0': { observations: { '0': [value] } } } }],
  structure: { dimensions: { observation: [{ id: 'TIME_PERIOD', values: [{ id: period }] }] } },
});

describe('the IMF soybean price (README sec. 5)', () => {
  it('reads the price in US dollars per tonne as exact minor units, and the month it is for', () => {
    const price = parseLatestSoybeanPrice(answer('445.171479476899'));
    expect(price).toMatchObject({ commodity: 'SOYBEANS', amount: 44_517, currency: 'USD', sourceName: 'IMF Primary Commodity Price System' });
    expect(price.observedDate.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });

  it('takes the newest month when the answer holds several', () => {
    const many = {
      dataSets: [{ series: { '0:0:0:0': { observations: { '0': ['100.00'], '1': ['110.00'] } } } }],
      structure: { dimensions: { observation: [{ id: 'TIME_PERIOD', values: [{ id: '2026-M09' }, { id: '2026-M10' }] }] } },
    };
    expect(parseLatestSoybeanPrice(many).amount).toBe(11_000);
  });

  it('refuses an answer with no price, a bad month, a non-text or zero price, or more than one series', () => {
    expect(() => parseLatestSoybeanPrice({})).toThrow(ImfPcpsError);
    expect(() => parseLatestSoybeanPrice(answer('445.17', 'November'))).toThrow(ImfPcpsError);
    expect(() => parseLatestSoybeanPrice(answer(445.17))).toThrow(ImfPcpsError);
    expect(() => parseLatestSoybeanPrice(answer('-3.00'))).toThrow(ImfPcpsError);
    expect(() => parseLatestSoybeanPrice(answer('0'))).toThrow(ImfPcpsError);
    const two = { ...answer('1.00'), dataSets: [{ series: { a: { observations: { '0': ['1.00'] } }, b: { observations: { '0': ['2.00'] } } } }] };
    expect(() => parseLatestSoybeanPrice(two)).toThrow(ImfPcpsError);
  });

  it('is a cross-check source for soybeans only, fetching one fixed address and following no redirect', async () => {
    const calls: { url: string; options: { maxRedirects?: number } }[] = [];
    const client = { get: async (url: string, options: { maxRedirects?: number }) => (calls.push({ url, options }), { data: answer('445.17') }) };
    const source = new ImfPcpsSoybeanSource(client as never);
    expect(source.role).toBe('cross-check');
    expect(source.commodities).toEqual(['SOYBEANS']);
    const fetched = await source.fetchPrices();
    expect(fetched.history).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.startsWith('https://api.imf.org/')).toBe(true);
    expect(calls[0]!.options.maxRedirects).toBe(0);
  });
});
