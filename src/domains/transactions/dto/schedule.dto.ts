import { IsEnum, IsInt, IsString, Matches, MaxLength, Min, MinLength, IsOptional } from 'class-validator';
import { MilestoneKind } from '../../../entities/domains/schedules/milestone-kind.enum.js';
import { IsCalendarDate } from '../../../validation/is-calendar-date.js';

const MAX_NAME_LENGTH = 200;
const CANONICAL_DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;
const HAS_VISIBLE_CHARACTER = /\S/;

export class CreateMilestoneDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'name must not be empty.' })
  name: string;

  @IsEnum(MilestoneKind)
  kind: MilestoneKind;

  @IsCalendarDate()
  dueDate: string;
}

/** The kind never changes after creation. */
export class UpdateMilestoneDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'name must not be empty.' })
  name?: string;

  @IsOptional()
  @IsCalendarDate()
  dueDate?: string;
}

export class CreateMonitoringDateDto {
  @IsCalendarDate()
  scheduledDate: string;
}

export class UpdateMonitoringDateDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsCalendarDate()
  scheduledDate: string;
}

export class CreateInstalmentDto {
  @IsCalendarDate()
  dueDate: string;

  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: 'amountInput must be a plain number with a dot for decimals, no commas, spaces or signs.' })
  amountInput: string;
}

export class UpdateInstalmentDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsOptional()
  @IsCalendarDate()
  dueDate?: string;

  @IsOptional()
  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: 'amountInput must be a plain number with a dot for decimals, no commas, spaces or signs.' })
  amountInput?: string;
}
