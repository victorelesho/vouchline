import axios, { type AxiosInstance } from 'axios';
import { readSheet } from 'read-excel-file/node';
import { Commodity } from '../../../entities/domains/commodities/commodity.enum.js';
import { PINK_SHEET_NAME, PinkSheetError, parseSoybeanHistory } from './pink-sheet-parser.js';
import type { PriceFetch, PriceSource } from './price-source.js';

export const COMMODITY_MARKETS_PAGE = 'https://www.worldbank.org/en/research/commodity-markets';
/** Only these hosts are ever fetched, however the page is worded (backend.md 6.3: never fetch an unchecked URL). */
const ALLOWED_HOSTS: ReadonlySet<string> = new Set(['www.worldbank.org', 'worldbank.org', 'thedocs.worldbank.org']);
const FILE_LINK = /https:\/\/thedocs\.worldbank\.org\/[^"'\s<>]*CMO-Historical-Data-Monthly\.xlsx/;
const PAGE_TIMEOUT_MS = 20_000;
const FILE_TIMEOUT_MS = 60_000;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function assertAllowed(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new PinkSheetError('The Pink Sheet link does not point at a World Bank address.');
  }
}

/**
 * Soybeans from the World Bank Pink Sheet (README sec. 5): resolves the current monthly file from the World
 * Bank page, downloads it with size and time limits, and reads the soybean price from it.
 */
export class WorldBankPinkSheetSource implements PriceSource {
  readonly id = 'world-bank-pink-sheet';
  readonly commodities = [Commodity.Soybeans] as const;

  constructor(private readonly client: AxiosInstance = axios.create()) {}

  async fetchPrices(): Promise<PriceFetch> {
    const page = await this.client.get<string>(COMMODITY_MARKETS_PAGE, {
      responseType: 'text',
      timeout: PAGE_TIMEOUT_MS,
      maxContentLength: MAX_PAGE_BYTES,
      maxRedirects: 3,
    });
    const link = FILE_LINK.exec(page.data)?.[0];
    if (!link) throw new PinkSheetError('The Pink Sheet file link was not found on the World Bank page.');
    assertAllowed(link);
    const file = await this.client.get<ArrayBuffer>(link, {
      responseType: 'arraybuffer',
      timeout: FILE_TIMEOUT_MS,
      maxContentLength: MAX_FILE_BYTES,
      maxRedirects: 3,
      beforeRedirect: (options) => assertAllowed(`https://${String(options.hostname)}${String(options.path)}`),
    });
    const rows = await readSheet(Buffer.from(file.data), PINK_SHEET_NAME);
    const history = parseSoybeanHistory(rows);
    return { latest: [history[history.length - 1]!], history };
  }
}
