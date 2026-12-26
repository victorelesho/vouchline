import axios, { type AxiosInstance } from 'axios';
import { Commodity } from '../../../entities/domains/commodities/commodity.enum.js';
import { Currency } from '../../../money/currency.js';
import { readVendorAmount } from '../../../money/vendor-amount.js';
import type { PriceFetch, PriceSource } from './price-source.js';

export const IMF_SOURCE_NAME = 'IMF Primary Commodity Price System';
/** World, soybeans, US dollars (a price level, not an index), monthly: US$ per metric tonne. */
const SOYBEANS_URL = 'https://api.imf.org/external/sdmx/2.1/data/IMF.RES,PCPS,9.0.0/G001.PSOYB.USD.M';
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 1024 * 1024;

export class ImfPcpsError extends Error {}

interface SdmxJson {
  dataSets?: { series?: Record<string, { observations?: Record<string, (string | number | null)[]> }> }[];
  structure?: { dimensions?: { observation?: { id: string; values: { id: string }[] }[] } };
}

/**
 * The newest monthly soybean price from the IMF's public data service (README sec. 5). It is a second source
 * kept beside the World Bank price for comparison: it never replaces it. The address is fixed here, so no
 * address from a response is ever fetched.
 */
export class ImfPcpsSoybeanSource implements PriceSource {
  readonly id = 'imf-pcps-soybeans';
  readonly commodities = [Commodity.Soybeans] as const;
  readonly role = 'cross-check' as const;

  constructor(private readonly client: AxiosInstance = axios.create()) {}

  async fetchPrices(): Promise<PriceFetch> {
    const response = await this.client.get<SdmxJson>(SOYBEANS_URL, {
      params: { lastNObservations: 1 },
      headers: { Accept: 'application/json' },
      timeout: TIMEOUT_MS,
      maxContentLength: MAX_BYTES,
      maxRedirects: 0,
    });
    const price = parseLatestSoybeanPrice(response.data);
    return { latest: [price], history: [] };
  }
}

/** Reads the one observation and its month out of the IMF's SDMX-JSON answer. Exported for testing. */
export function parseLatestSoybeanPrice(data: SdmxJson): PriceFetch['latest'][number] {
  const series = Object.values(data.dataSets?.[0]?.series ?? {});
  if (series.length !== 1) throw new ImfPcpsError('The IMF answer did not hold exactly one soybean series.');
  const observations = series[0]!.observations ?? {};
  const indexes = Object.keys(observations);
  if (indexes.length === 0) throw new ImfPcpsError('The IMF answer held no soybean price.');
  const latestIndex = indexes.map(Number).sort((a, b) => b - a)[0]!;
  const value = observations[String(latestIndex)]?.[0];
  const period = data.structure?.dimensions?.observation?.find((dimension) => dimension.id === 'TIME_PERIOD')?.values[latestIndex]?.id;
  const match = typeof period === 'string' ? /^(\d{4})-M(0[1-9]|1[0-2])$/.exec(period) : null;
  if (!match) throw new ImfPcpsError('The IMF answer gave an unreadable month.');
  if (typeof value !== 'string') throw new ImfPcpsError('The IMF answer gave an unreadable price.');
  // The text is cut, never converted to a number, so no floating-point error can enter.
  const text = value.replace(/^(\d+\.\d{1,12})\d*$/, '$1');
  let amount: number;
  try {
    amount = readVendorAmount(text, Currency.Usd).amount;
  } catch {
    throw new ImfPcpsError('The IMF price was not a usable amount.');
  }
  return {
    commodity: Commodity.Soybeans,
    amount,
    currency: Currency.Usd,
    observedDate: new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)),
    basis: 'Monthly price, US dollars per metric tonne',
    sourceName: IMF_SOURCE_NAME,
  };
}
