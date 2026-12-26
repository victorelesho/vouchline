import axios, { type AxiosInstance } from 'axios';
import { Currency } from '../../../money/currency.js';
import type { ExchangeRateSource, ReportedRate } from './price-source.js';

export const EXCHANGE_RATE_URL = 'https://open.er-api.com/v6/latest/USD';
/** The provider asks for attribution wherever its rates are shown. */
export const EXCHANGE_RATE_SOURCE_NAME = 'ExchangeRate-API (open.er-api.com)';
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 1024 * 1024;
const NGN_RATE = /"NGN"\s*:\s*(\d+(?:\.\d+)?)\s*[,}]/;

export class ExchangeRateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExchangeRateError';
  }
}

/**
 * USD to NGN from open.er-api.com (daily). The body is read as text so the rate keeps every digit the
 * provider wrote; it is never turned into a floating-point number.
 */
export class OpenErApiSource implements ExchangeRateSource {
  readonly id = 'open-er-api';

  constructor(private readonly client: AxiosInstance = axios.create()) {}

  async fetchRate(): Promise<ReportedRate> {
    const response = await this.client.get<string>(EXCHANGE_RATE_URL, {
      responseType: 'text',
      transformResponse: (body: string) => body,
      timeout: TIMEOUT_MS,
      maxContentLength: MAX_BYTES,
      maxRedirects: 0,
    });
    const body = response.data;
    let parsed: { result?: unknown; base_code?: unknown; time_last_update_unix?: unknown };
    try {
      parsed = JSON.parse(body) as typeof parsed;
    } catch {
      throw new ExchangeRateError('The exchange rate answer was not readable.');
    }
    if (parsed.result !== 'success' || parsed.base_code !== 'USD') throw new ExchangeRateError('The exchange rate source reported a failure.');
    const rateText = NGN_RATE.exec(body)?.[1];
    if (!rateText) throw new ExchangeRateError('The exchange rate source gave no NGN rate.');
    const seconds = parsed.time_last_update_unix;
    if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0) throw new ExchangeRateError('The exchange rate source gave no update time.');
    return { from: Currency.Usd, to: Currency.Ngn, rateText, sourceName: EXCHANGE_RATE_SOURCE_NAME, sourceUpdatedDateTime: new Date(seconds * 1000) };
  }
}
