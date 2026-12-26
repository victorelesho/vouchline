import type { AxiosAdapter, AxiosInstance } from 'axios';
import axios from 'axios';
import { describe, expect, it } from 'vitest';
import { ExchangeRateError, OpenErApiSource } from './open-er-api.adapter.js';

const clientAnswering = (body: string, status = 200): AxiosInstance => {
  const adapter: AxiosAdapter = async (config) => ({ data: body, status, statusText: '', headers: {}, config });
  return axios.create({ adapter, validateStatus: (code) => code < 400 });
};

const good = '{"result":"success","base_code":"USD","time_last_update_unix":1798243351,"rates":{"USD":1,"NGN":1520.31,"AED":3.6725}}';

describe('README sec. 5: the USD to NGN adapter', () => {
  it('keeps every digit of the rate and the time the provider gave', async () => {
    const rate = await new OpenErApiSource(clientAnswering(good)).fetchRate();
    expect(rate).toMatchObject({ from: 'USD', to: 'NGN', rateText: '1520.31' });
    expect(rate.sourceUpdatedDateTime.toISOString()).toBe('2026-12-26T00:02:31.000Z');
  });

  it('reads a whole-number rate', async () => {
    const rate = await new OpenErApiSource(clientAnswering(good.replace('1520.31', '1500'))).fetchRate();
    expect(rate.rateText).toBe('1500');
  });

  it.each([
    ['a failure answer', '{"result":"error","error-type":"quota-reached"}'],
    ['no NGN rate', good.replace('"NGN":1520.31,', '')],
    ['an unreadable body', '<html>maintenance</html>'],
    ['no update time', good.replace('"time_last_update_unix":1798243351,', '')],
    ['another base currency', good.replace('"base_code":"USD"', '"base_code":"EUR"')],
  ])('refuses %s, so the last good rate stays', async (_name, body) => {
    await expect(new OpenErApiSource(clientAnswering(body)).fetchRate()).rejects.toBeInstanceOf(ExchangeRateError);
  });

  it('fails when the provider answers with an error status', async () => {
    await expect(new OpenErApiSource(clientAnswering('{}', 429)).fetchRate()).rejects.toThrow();
  });
});
