/**
 * R23: what a position has received back is applied to its instalments in due
 * date order, each filled before the next. `amounts` are in that order and
 * `repaid` is the position's net repayments, both in minor units. Returns what
 * each instalment has been paid. Calculated every time, never stored (R19).
 */
export function allocateRepaid(amounts: readonly number[], repaid: number): number[] {
  let left = repaid;
  return amounts.map((amount) => {
    const paid = Math.min(amount, left);
    left -= paid;
    return paid;
  });
}
