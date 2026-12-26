import {
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Commodity } from '../../../entities/domains/commodities/commodity.enum.js';
import { OrganizationDomain } from '../../../entities/domains/organizations/organization-domain.enum.js';
import { TransactionStatus } from '../../../entities/domains/transactions/transaction-status.enum.js';
import { VolumeInputUnit } from '../../../money/volume.js';
import { SearchSortQueryDto } from '../../../pagination/page-query.dto.js';
import { IsCalendarDate } from '../../../validation/is-calendar-date.js';

const MAX_ACTIVITY_LENGTH = 200;
/** Typed numbers travel as canonical decimal strings: dot separator, no grouping, no sign, no exponent (CLAUDE.md sec. 5.9). */
const CANONICAL_DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;
const CANONICAL_MESSAGE = 'must be a plain number with a dot for decimals, no commas, spaces or signs.';
const HAS_VISIBLE_CHARACTER = /\S/;

/** R15, R28: the trade, its investee, commodity, expectations and prices (per tonne, in naira). */
export class CreateTransactionDto {
  @IsMongoId()
  _investeeOrganizationId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ACTIVITY_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'activity must not be empty.' })
  activity: string;

  @IsEnum(Commodity)
  commodity: Commodity;

  /** A calendar date: ISO 8601 at 00:00:00.000Z. */
  @IsCalendarDate()
  startDate: string;

  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `expectedVolumeInput ${CANONICAL_MESSAGE}` })
  expectedVolumeInput: string;

  @IsEnum(VolumeInputUnit)
  expectedVolumeUnit: VolumeInputUnit;

  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `procurementPriceInput ${CANONICAL_MESSAGE}` })
  procurementPriceInput: string;

  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `projectedSellingPriceInput ${CANONICAL_MESSAGE}` })
  projectedSellingPriceInput: string;

  /** Basis points; 1000 is 10%. Defaults to 1000. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  shortfallThresholdBasisPoints?: number;
}

/** What may change after creation. The investee never changes. `version` is what the screen last read. */
export class UpdateTransactionDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ACTIVITY_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'activity must not be empty.' })
  activity?: string;

  @IsOptional()
  @IsEnum(Commodity)
  commodity?: Commodity;

  @IsOptional()
  @IsCalendarDate()
  startDate?: string;

  @IsOptional()
  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `expectedVolumeInput ${CANONICAL_MESSAGE}` })
  expectedVolumeInput?: string;

  /** Required together with the volume, so the number is never read in the wrong unit. */
  @ValidateIf((dto: UpdateTransactionDto) => dto.expectedVolumeInput !== undefined)
  @IsEnum(VolumeInputUnit)
  expectedVolumeUnit?: VolumeInputUnit;

  @IsOptional()
  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `procurementPriceInput ${CANONICAL_MESSAGE}` })
  procurementPriceInput?: string;

  @IsOptional()
  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `projectedSellingPriceInput ${CANONICAL_MESSAGE}` })
  projectedSellingPriceInput?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  shortfallThresholdBasisPoints?: number;
}

/** The version the screen last read, so archiving a record someone else just changed is refused. */
export class VersionDto {
  @IsInt()
  @Min(0)
  version: number;
}

export class TransactionListQueryDto extends SearchSortQueryDto {
  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @IsOptional()
  @IsEnum(Commodity)
  commodity?: Commodity;

  @IsOptional()
  @IsMongoId()
  _investeeOrganizationId?: string;

  /** Only transactions this investor holds a live position in. */
  @IsOptional()
  @IsMongoId()
  _investorOrganizationId?: string;

  /** `true` lists archived transactions; the default hides them. */
  @IsOptional()
  @IsIn(['true', 'false'])
  archived?: 'true' | 'false';
}

export class CreatePositionDto {
  @IsMongoId()
  _investorOrganizationId: string;

  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `capitalInput ${CANONICAL_MESSAGE}` })
  capitalInput: string;
}

export class UpdatePositionDto {
  @IsInt()
  @Min(0)
  version: number;

  @IsString()
  @Matches(CANONICAL_DECIMAL, { message: `capitalInput ${CANONICAL_MESSAGE}` })
  capitalInput: string;
}

/** Which kind of organization a transaction form is choosing from. */
export class OrganizationOptionsQueryDto {
  @IsIn([OrganizationDomain.Investor, OrganizationDomain.Investee])
  domain: OrganizationDomain.Investor | OrganizationDomain.Investee;

  /** Typed in the picker, so a long list is found by name instead of scrolled. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}
