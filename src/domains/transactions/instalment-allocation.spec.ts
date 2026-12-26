import { describe, expect, it } from 'vitest';
import { allocateRepaid } from './instalment-allocation.js';

describe('R23: repayments are applied to instalments in due-date order', () => {
  it('fills the first instalment before the next', () => {
    expect(allocateRepaid([2_000, 8_000], 1_500)).toEqual([1_500, 0]);
    expect(allocateRepaid([2_000, 8_000], 2_000)).toEqual([2_000, 0]);
    expect(allocateRepaid([2_000, 8_000], 5_000)).toEqual([2_000, 3_000]);
  });

  it('pays everything when the whole amount has come back, and nothing when nothing has', () => {
    expect(allocateRepaid([2_000, 8_000], 10_000)).toEqual([2_000, 8_000]);
    expect(allocateRepaid([2_000, 8_000], 0)).toEqual([0, 0]);
    expect(allocateRepaid([], 5_000)).toEqual([]);
  });
});
