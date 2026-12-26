import { describe, expect, it } from 'vitest';
import { formatPercent } from './alert-views.js';

describe('R20: the shortfall is written exactly, with no floating point', () => {
  it.each([
    [2000, '20%'],
    [1250, '12.5%'],
    [1005, '10.05%'],
    [1, '0.01%'],
    [10_000, '100%'],
  ])('%i basis points reads %s', (basisPoints, text) => {
    expect(formatPercent(basisPoints)).toBe(text);
  });
});
