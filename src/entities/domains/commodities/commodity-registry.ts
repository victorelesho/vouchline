import { Commodity } from './commodity.enum.js';

export interface CommodityDefinition {
  /** The name people see. */
  readonly name: string;
  /** True when a live source keeps the price current. Otherwise people set it, as MANUAL or SIMULATED (R29). */
  readonly livePrice: boolean;
}

/**
 * Display data for every commodity. Volumes are always kilograms and prices are
 * quoted per tonne, so no unit is stored here.
 */
export const COMMODITY_REGISTRY: Readonly<Record<Commodity, CommodityDefinition>> = {
  [Commodity.Sesame]: { name: 'Sesame', livePrice: false },
  [Commodity.Soybeans]: { name: 'Soybeans', livePrice: true },
  [Commodity.LithiumOre]: { name: 'Lithium ore', livePrice: false },
};

export function isCommodity(value: unknown): value is Commodity {
  return typeof value === 'string' && Object.values(Commodity).includes(value as Commodity);
}
