import { IsEnum, IsOptional } from 'class-validator';
import { RoleCode } from '../../../entities/domains/roles/role-code.enum.js';
import { UserStatus } from '../../../entities/domains/users/user-status.enum.js';
import { SearchSortQueryDto } from '../../../pagination/page-query.dto.js';
import { InviteeProfileDto } from '../../users/dto/invitee-profile.dto.js';

/** R50: the person's details and their role (Monitoring Officer or Reviewer). */
export class InviteMemberDto extends InviteeProfileDto {
  @IsEnum(RoleCode)
  roleCode: RoleCode;
}

export class ChangeRoleDto {
  @IsEnum(RoleCode)
  roleCode: RoleCode;
}

export class TeamListQueryDto extends SearchSortQueryDto {
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;
}
