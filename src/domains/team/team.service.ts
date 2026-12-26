import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import type { RoleCode } from '../../entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../../entities/domains/roles/role.schema.js';
import { User, type UserDocument } from '../../entities/domains/users/user.schema.js';
import { describePermissionsForDomain } from '../../entities/permissions/permission-domain.js';
import { paginateBySkip, readSkipLimit, type SkipLimitPage } from '../../pagination/skip-limit.js';
import { readSort, searchFilter } from '../../pagination/search-sort.js';
import { DomainErrorCode, notFound, ownerProtected } from '../domain-errors.js';
import { toMemberView, type MemberView, type UserLean } from '../users/member-view.js';
import { UserLifecycleService } from '../users/user-lifecycle.service.js';
import type { InviteMemberDto, TeamListQueryDto } from './dto/team.dto.js';

export interface RoleView {
  code: string;
  name: string;
  permissions: { permission: string; description: string }[];
}

export interface InvitationResult {
  member: MemberView;
  /** False when the member was saved but the email failed; the screen offers Resend. */
  invitationEmailSent: boolean;
}

/**
 * The Vouchline team (R50 to R55). Everything here acts only on users of the
 * owner's own organization; any other id behaves as if it did not exist (R6).
 */
@Injectable()
export class TeamService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Role.name) private readonly roles: Model<RoleDocument>,
    private readonly lifecycle: UserLifecycleService,
  ) {}

  async list(actor: AuthenticatedUser, query: TeamListQueryDto): Promise<SkipLimitPage<MemberView>> {
    const { skip, limit } = readSkipLimit(query);
    const page = await paginateBySkip<UserDocument, UserLean>(this.users, {
      filter: {
        _organizationId: new Types.ObjectId(actor.access._organizationId),
        ...(query.status ? { status: query.status } : {}),
        ...searchFilter<UserDocument>(['firstName', 'lastName', 'email'], query.search),
      },
      sort: readSort(query, { name: 'lastName', email: 'email', status: 'status' }, { isOwner: -1, createdAt: 1 }),
      skip,
      limit,
    });
    const rolesById = await this.roleLookup();
    return {
      ...page,
      items: page.items.map((user) =>
        toMemberView(user, user._roleId ? rolesById.get(user._roleId.toHexString()) : undefined),
      ),
    };
  }

  /** The roles an owner can choose from, with what each one allows, in words. */
  async listRoles(): Promise<RoleView[]> {
    const described = describePermissionsForDomain(OrganizationDomain.Internal);
    const roles = await this.roles.find({ domain: OrganizationDomain.Internal }).sort({ name: 1 }).lean();
    return roles.map((role) => ({
      code: role.code,
      name: role.name,
      permissions: described.filter(({ permission }) => role.permissions.includes(permission)),
    }));
  }

  async invite(actor: AuthenticatedUser, dto: InviteMemberDto): Promise<InvitationResult> {
    const role = await this.roleByCode(dto.roleCode);
    const { user, invitationEmailSent } = await this.lifecycle.invite({
      actor,
      profile: dto,
      _organizationId: new Types.ObjectId(actor.access._organizationId),
      _roleId: role._id,
      isOwner: false,
    });
    return { member: toMemberView(user, role), invitationEmailSent };
  }

  async resendInvitation(actor: AuthenticatedUser, id: string): Promise<{ invitationEmailSent: boolean }> {
    const member = await this.findMember(actor, id);
    return { invitationEmailSent: await this.lifecycle.resendInvitation(actor, member) };
  }

  async cancelInvitation(actor: AuthenticatedUser, id: string): Promise<void> {
    await this.lifecycle.cancelInvitation(actor, await this.findMember(actor, id));
  }

  async changeRole(actor: AuthenticatedUser, id: string, roleCode: RoleCode): Promise<MemberView> {
    const member = await this.findMember(actor, id);
    if (member.isOwner) throw ownerProtected();
    const role = await this.roleByCode(roleCode);
    await this.lifecycle.changeRole(actor, member, role);
    return toMemberView({ ...member.toObject(), _id: member._id }, role);
  }

  async deactivate(actor: AuthenticatedUser, id: string): Promise<void> {
    const member = await this.findMember(actor, id);
    if (member.isOwner) throw ownerProtected();
    await this.lifecycle.deactivate(actor, member);
  }

  async reactivate(actor: AuthenticatedUser, id: string): Promise<void> {
    await this.lifecycle.reactivate(actor, await this.findMember(actor, id));
  }

  /** A user of the owner's own organization, or "not found" for anything else. */
  private async findMember(actor: AuthenticatedUser, id: string): Promise<UserDocument> {
    if (!Types.ObjectId.isValid(id)) throw notFound();
    const member = await this.users.findOne({
      _id: new Types.ObjectId(id),
      _organizationId: new Types.ObjectId(actor.access._organizationId),
    });
    if (!member) throw notFound();
    return member;
  }

  private async roleByCode(code: RoleCode): Promise<RoleDocument> {
    const role = await this.roles.findOne({ code, domain: OrganizationDomain.Internal });
    if (!role) {
      throw new BadRequestException({
        statusCode: 400,
        code: DomainErrorCode.InvalidRole,
        message: 'That role is not available.',
      });
    }
    return role;
  }

  private async roleLookup(): Promise<Map<string, { code: string; name: string }>> {
    const roles = await this.roles.find({ domain: OrganizationDomain.Internal }).lean();
    return new Map(roles.map((role) => [role._id.toHexString(), { code: role.code, name: role.name }]));
  }
}
