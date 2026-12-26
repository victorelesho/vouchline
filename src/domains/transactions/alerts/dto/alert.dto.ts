import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { IsCalendarDate } from '../../../../validation/is-calendar-date.js';
import { VersionDto } from '../../dto/transaction.dto.js';

const HAS_VISIBLE_CHARACTER = /\S/;

/** R26: a note is required to resolve an alert. */
export class ResolveAlertDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'note must not be empty.' })
  note: string;
}

/** R35: what Vouchline asks for, with an optional due date. */
export class CreateRecommendationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'text must not be empty.' })
  text: string;

  @IsOptional()
  @IsCalendarDate()
  dueDate?: string;
}

export class UpdateRecommendationDto extends VersionDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'text must not be empty.' })
  text?: string;

  // null clears the date.
  @IsOptional()
  @IsCalendarDate()
  dueDate?: string | null;
}
