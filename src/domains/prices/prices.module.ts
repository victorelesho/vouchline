import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { EntitiesModule } from '../../entities/entities.module.js';
import { PriceReader } from './price-reader.service.js';
import { PriceRefreshService } from './price-refresh.service.js';
import { PriceSettingController, PricesController } from './prices.controller.js';
import { PricesService } from './prices.service.js';
import { ImfPcpsSoybeanSource } from './sources/imf-pcps.adapter.js';
import { OpenErApiSource } from './sources/open-er-api.adapter.js';
import { EXCHANGE_RATE_SOURCE, PRICE_SOURCES } from './sources/price-source.js';
import { WorldBankPinkSheetSource } from './sources/world-bank-pink-sheet.adapter.js';

/**
 * Market prices (README sec. 5). The sources are adapters behind two tokens, so another commodity or source is
 * added here without touching the transaction flow (CLAUDE.md sec. 5.3).
 */
@Module({
  imports: [ActivityModule, EntitiesModule],
  controllers: [PricesController, PriceSettingController],
  providers: [
    PriceReader,
    PriceRefreshService,
    PricesService,
    { provide: PRICE_SOURCES, useFactory: () => [new WorldBankPinkSheetSource(), new ImfPcpsSoybeanSource()] },
    { provide: EXCHANGE_RATE_SOURCE, useFactory: () => new OpenErApiSource() },
  ],
  exports: [PriceReader, PriceRefreshService, PricesService],
})
export class PricesModule {}
