import { IsIn, IsString, Matches } from 'class-validator';
import { PriceKind } from '../../../entities/domains/prices/price-kind.enum.js';

const CANONICAL_DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;

/** A price a person sets for a commodity with no live source (README R29). Naira per tonne, as a typed decimal. */
export class SetPriceDto {
  @IsIn([PriceKind.Manual, PriceKind.Simulated])
  kind: PriceKind.Manual | PriceKind.Simulated;

  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: 'priceInput must be a plain number with a dot for decimals, no commas, spaces or signs.' })
  priceInput: string;
}
