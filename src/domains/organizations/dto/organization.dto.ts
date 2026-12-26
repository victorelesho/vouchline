import { Type } from 'class-transformer';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
  IsEnum,
} from 'class-validator';
import { OrganizationDomain } from '../../../entities/domains/organizations/organization-domain.enum.js';
import { OrganizationStatus } from '../../../entities/domains/organizations/organization-status.enum.js';
import { SearchSortQueryDto } from '../../../pagination/page-query.dto.js';
import { InviteeProfileDto } from '../../users/dto/invitee-profile.dto.js';

const MAX_ORGANIZATION_NAME_LENGTH = 120;

/** The two types an owner can create. The Vouchline organization itself is seeded. */
export const EXTERNAL_DOMAINS = [OrganizationDomain.Investor, OrganizationDomain.Investee] as const;

/** R56: the name, the type (which sets the portal and never changes) and the owner to invite. */
export class CreateOrganizationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ORGANIZATION_NAME_LENGTH)
  @Matches(/\S/, { message: 'name must not be empty.' })
  name: string;

  @IsIn(EXTERNAL_DOMAINS)
  domain: (typeof EXTERNAL_DOMAINS)[number];

  // IsObject first: ValidateNested alone lets a missing value through.
  @IsObject()
  @ValidateNested()
  @Type(() => InviteeProfileDto)
  owner: InviteeProfileDto;
}

export class OrganizationListQueryDto extends SearchSortQueryDto {
  @IsOptional()
  @IsIn(EXTERNAL_DOMAINS)
  domain?: (typeof EXTERNAL_DOMAINS)[number];

  @IsOptional()
  @IsEnum(OrganizationStatus)
  status?: OrganizationStatus;
}
