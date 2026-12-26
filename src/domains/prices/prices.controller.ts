import { Body, Controller, Get, HttpCode, Param, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalOwnerOnly } from '../../auth/access/internal-owner-only.decorator.js';
import { InternalStaffOnly } from '../../auth/access/internal-staff-only.decorator.js';
import { SetPriceDto } from './dto/price.dto.js';
import type { PricesView } from './price-reader.service.js';
import { PricesService } from './prices.service.js';
import type { MarketPriceView } from './price-views.js';

/** The Prices page: every commodity's price and its state, for Vouchline staff. */
@InternalStaffOnly()
@Controller('prices')
export class PricesController {
  constructor(private readonly prices: PricesService) {}

  @Get()
  list(): Promise<PricesView> {
    return this.prices.list();
  }
}

/** Setting a manual or simulated price is owner-only, never a permission (README R29). */
@InternalOwnerOnly()
@Controller('prices')
export class PriceSettingController {
  constructor(private readonly prices: PricesService) {}

  @Put(':commodity')
  @HttpCode(200)
  set(@Req() request: Request, @Param('commodity') commodity: string, @Body() dto: SetPriceDto): Promise<MarketPriceView> {
    return this.prices.set(request.user!, this.prices.commodityOf(commodity), dto);
  }
}
