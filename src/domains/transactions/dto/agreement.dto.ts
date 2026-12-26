import { IsInt, IsMongoId, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { IsCalendarDate } from '../../../validation/is-calendar-date.js';

const MAX_REFERENCE_LENGTH = 100;
const HAS_VISIBLE_CHARACTER = /\S/;

/** R4: which investor gets access to the transaction, under which contract reference, from when. */
export class CreateAgreementDto {
  @IsMongoId()
  _investorOrganizationId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REFERENCE_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'reference must not be empty.' })
  reference: string;

  /** A calendar date: ISO 8601 at 00:00:00.000Z. */
  @IsCalendarDate()
  startDate: string;
}

/** What may change after creation: the reference and the start date. `version` is what the screen last read. */
export class UpdateAgreementDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REFERENCE_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'reference must not be empty.' })
  reference?: string;

  @IsOptional()
  @IsCalendarDate()
  startDate?: string;
}
