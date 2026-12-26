import { Commodity } from './commodity.enum.js';

export interface CommodityDefinition {
  /** The name people see. */
  readonly name: string;
}

/**
 * Display data for every commodity. Volumes are always kilograms and prices are
 * quoted per tonne, so no unit is stored here. Price sources are added with the
 * market-price slice.
 */
export const COMMODITY_REGISTRY: Readonly<Record<Commodity, CommodityDefinition>> = {
  [Commodity.Sesame]: { name: 'Sesame' },
  [Commodity.Soybeans]: { name: 'Soybeans' },
  [Commodity.LithiumOre]: { name: 'Lithium ore' },
};

export function isCommodity(value: unknown): value is Commodity {
  return typeof value === 'string' && Object.values(Commodity).includes(value as Commodity);
}
