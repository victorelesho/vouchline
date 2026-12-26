import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { FindingBasis } from '../../../../entities/domains/reports/finding-basis.enum.js';
import { VolumeInputUnit } from '../../../../money/volume.js';
import { IsCalendarDate } from '../../../../validation/is-calendar-date.js';

const MAX_SUMMARY_LENGTH = 4000;
const MAX_STATEMENT_LENGTH = 2000;
const MAX_REASON_LENGTH = 500;
const MAX_FINDINGS = 50;
const MAX_REFERENCES = 50;
const CANONICAL_DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;
const HAS_VISIBLE_CHARACTER = /\S/;

/** R9, R10, R11, R33, R37: one finding, with what it rests on and what it supports. */
export class FindingDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_STATEMENT_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'statement must not be empty.' })
  statement: string;

  @IsEnum(FindingBasis)
  basis: FindingBasis;

  /** A typed volume as a plain decimal string, such as "80". Sent with `volumeUnit`. */
  @IsOptional()
  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: 'volumeInput must be a plain number with a dot for decimals, no commas, spaces or signs.' })
  volumeInput?: string;

  @ValidateIf((dto: FindingDto) => dto.volumeInput !== undefined)
  @IsEnum(VolumeInputUnit)
  volumeUnit?: VolumeInputUnit;

  @IsOptional()
  @IsBoolean()
  procurementComplete?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_REFERENCES)
  @IsMongoId({ each: true })
  milestoneIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_REFERENCES)
  @IsMongoId({ each: true })
  evidenceIds?: string[];
}

export class CreateReportDto {
  /** A calendar date: ISO 8601 at 00:00:00.000Z. */
  @IsCalendarDate()
  visitDate: string;

  @IsOptional()
  @IsMongoId()
  monitoringDateId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_SUMMARY_LENGTH)
  summary?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FINDINGS)
  @ValidateNested({ each: true })
  @Type(() => FindingDto)
  findings?: FindingDto[];
}

/** A change to a draft. `findings`, when sent, replaces the whole list. */
export class UpdateReportDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsOptional()
  @IsCalendarDate()
  visitDate?: string;

  /** Send `null` to detach the report from a scheduled date. */
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsMongoId()
  monitoringDateId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_SUMMARY_LENGTH)
  summary?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FINDINGS)
  @ValidateNested({ each: true })
  @Type(() => FindingDto)
  findings?: FindingDto[];
}

/** R7: a reason is required to send a verified report back to draft. */
export class ReturnReportDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REASON_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'reason must not be empty.' })
  reason: string;
}

/** R13: a published report is amended by a new version, and says why. */
export class AmendReportDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REASON_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'reason must not be empty.' })
  reason: string;
}
