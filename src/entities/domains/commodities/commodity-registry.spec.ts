import { describe, expect, it } from 'vitest';
import { COMMODITY_REGISTRY, isCommodity } from './commodity-registry.js';
import { Commodity } from './commodity.enum.js';

describe('R28 every transaction links to a commodity from the fixed list', () => {
  it('has a display name for every commodity in the list', () => {
    for (const code of Object.values(Commodity)) {
      expect(COMMODITY_REGISTRY[code].name.length).toBeGreaterThan(0);
    }
    expect(Object.keys(COMMODITY_REGISTRY).sort()).toEqual(Object.values(Commodity).sort());
  });

  it('recognises only listed commodities', () => {
    expect(isCommodity('SESAME')).toBe(true);
    expect(isCommodity('LITHIUM_ORE')).toBe(true);
    expect(isCommodity('GOLD')).toBe(false);
    expect(isCommodity(undefined)).toBe(false);
  });
});
