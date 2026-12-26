import { Currency } from '../../money/currency.js';
import { addMoney, money, subtractMoney, sumMoney, type Money } from '../../money/money.js';

/** What one position holds: its capital and what has come back (net of reversals). */
export interface PositionAmounts {
  capital: Money;
  repaid: Money;
}

/** R16: deployed, repaid and outstanding. Calculated from positions, never typed in (R19). */
export interface Exposure {
  deployed: Money;
  repaid: Money;
  outstanding: Money;
}

export function zeroExposure(currency: Currency = Currency.Ngn): Exposure {
  return { deployed: money(0, currency), repaid: money(0, currency), outstanding: money(0, currency) };
}

/** One position: outstanding = capital - repayments received (R16). */
export function positionExposure(position: PositionAmounts): Exposure {
  return {
    deployed: position.capital,
    repaid: position.repaid,
    outstanding: subtractMoney(position.capital, position.repaid),
  };
}

/** An investor's exposure is the sum across its positions; a transaction's is the sum across its own (R16). */
export function sumExposure(positions: readonly PositionAmounts[], currency: Currency = Currency.Ngn): Exposure {
  const parts = positions.map(positionExposure);
  return {
    deployed: sumMoney(parts.map((part) => part.deployed), currency),
    repaid: sumMoney(parts.map((part) => part.repaid), currency),
    outstanding: parts.reduce((total, part) => addMoney(total, part.outstanding), money(0, currency)),
  };
}
