import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import { COMMODITY_REGISTRY, isCommodity } from '../../entities/domains/commodities/commodity-registry.js';
import { PriceObservation, type PriceObservationDocument } from '../../entities/domains/prices/price-observation.schema.js';
import { businessCalendarDate } from '../../time/business-day.js';
import { CommodityPrice, type CommodityPriceDocument } from '../../entities/domains/prices/commodity-price.schema.js';
import { PriceKind } from '../../entities/domains/prices/price-kind.enum.js';
import { Currency } from '../../money/currency.js';
import { ClockService } from '../../time/clock.service.js';
import { ActivityService } from '../activity/activity.service.js';
import { invalidState, notFound } from '../domain-errors.js';
import { readPositiveMoney } from '../transactions/money-input.js';
import type { SetPriceDto } from './dto/price.dto.js';
import type { Commodity } from '../../entities/domains/commodities/commodity.enum.js';
import { PriceReader, type PricesView } from './price-reader.service.js';
import type { MarketPriceView } from './price-views.js';

/** What a manual or simulated price says about itself (R29): who set it is kept, and the basis is plain. */
const MANUAL_BASIS: Readonly<Record<PriceKind.Manual | PriceKind.Simulated, string>> = {
  [PriceKind.Manual]: 'Per tonne, entered by Vouchline',
  [PriceKind.Simulated]: 'Per tonne, simulated for testing',
};
const SET_SOURCE_NAME = 'Set by Vouchline';

/** Setting prices for commodities that have no live source (README sec. 5). Owner only; every change is in the history. */
@Injectable()
export class PricesService {
  constructor(
    @InjectModel(CommodityPrice.name) private readonly prices: Model<CommodityPriceDocument>,
    @InjectModel(PriceObservation.name) private readonly observations: Model<PriceObservationDocument>,
    private readonly reader: PriceReader,
    private readonly activity: ActivityService,
    private readonly clock: ClockService,
  ) {}

  list(): Promise<PricesView> {
    return this.reader.all();
  }

  /** The commodity as text from the route, checked here so an unknown one is "not found". */
  commodityOf(value: string): Commodity {
    if (!isCommodity(value)) throw notFound();
    return value;
  }

  async set(actor: AuthenticatedUser, commodity: Commodity, dto: SetPriceDto): Promise<MarketPriceView> {
    if (COMMODITY_REGISTRY[commodity].livePrice) throw invalidState('This commodity is priced by a live source, so its price cannot be set by hand.');
    const price = readPositiveMoney('priceInput', dto.priceInput);
    const now = this.clock.now();
    await this.prices.updateOne(
      { commodity },
      {
        $set: {
          kind: dto.kind,
          amount: price.amount,
          currency: Currency.Ngn,
          basis: MANUAL_BASIS[dto.kind],
          sourceName: SET_SOURCE_NAME,
          observedDate: null,
          updatedDateTime: now,
          refreshFailedDateTime: null,
          setBy: {
            _userId: new Types.ObjectId(actor._userId),
            firstName: actor.access.firstName,
            ...(actor.access.middleName ? { middleName: actor.access.middleName } : {}),
            lastName: actor.access.lastName,
            occurredDateTime: now,
          },
        },
      },
      { upsert: true },
    );
    // The history keeps the last price set each day.
    await this.observations.updateOne(
      { commodity, kind: dto.kind, observedDate: businessCalendarDate(now) },
      { $set: { amount: price.amount, currency: Currency.Ngn, sourceName: SET_SOURCE_NAME } },
      { upsert: true },
    );
    await this.activity.record({
      _userId: new Types.ObjectId(actor._userId),
      _organizationId: new Types.ObjectId(actor.access._organizationId),
      action: ActivityAction.PriceSet,
    });
    return this.reader.priceOf(commodity);
  }
}
