import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { IsCalendarDate } from '../../../validation/is-calendar-date.js';

const CANONICAL_DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;
const MAX_REASON_LENGTH = 500;

/** R17: an amount above zero and no more than the position's outstanding amount. */
export class RecordRepaymentDto {
  @IsString()
  @Matches(CANONICAL_DECIMAL, {
    message: 'amountInput must be a plain number with a dot for decimals, no commas, spaces or signs.',
  })
  amountInput: string;

  /** The day the money came back: a calendar date at midnight UTC, not before the start and not in the future. */
  @IsCalendarDate()
  repaymentDate: string;
}

/** R18: a wrong repayment is cancelled by a reversal that says why. */
export class ReverseRepaymentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REASON_LENGTH)
  @Matches(/\S/, { message: 'reason must not be empty.' })
  reason: string;
}
