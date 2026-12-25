import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, type Model } from 'mongoose';
import { OrganizationStatus } from '../../entities/domains/organizations/organization-status.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../../entities/domains/organizations/organization.schema.js';
import { Role, type RoleDocument } from '../../entities/domains/roles/role.schema.js';
import { UserStatus } from '../../entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../../entities/domains/users/user.schema.js';
import { effectivePermissions } from '../../entities/permissions/permission-domain.js';
import { ClockService } from '../../time/clock.service.js';
import type { SessionAccess } from './session-access.js';

/**
 * Works out what a user may do right now, from the database. Used at sign-in
 * and whenever the permission snapshot in a session goes stale.
 */
@Injectable()
export class AccessService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Organization.name)
    private readonly organizations: Model<OrganizationDocument>,
    @InjectModel(Role.name) private readonly roles: Model<RoleDocument>,
    private readonly clock: ClockService,
  ) {}

  /** True if the user's password was changed or reset after `since`. */
  async passwordChangedSince(userId: string, since: Date): Promise<boolean> {
    if (!isValidObjectId(userId) || Number.isNaN(since.getTime())) return false;
    const changed = await this.users.exists({
      _id: userId,
      passwordChangedDateTime: { $gt: since },
    });
    return changed !== null;
  }

  /**
   * Returns the user's access, or `null` when they may not be signed in:
   * unknown, not ACTIVE (R48, R51), or their organization is archived.
   */
  async load(userId: string): Promise<SessionAccess | null> {
    if (!isValidObjectId(userId)) return null;
    const user = await this.users.findById(userId);
    if (!user || user.status !== UserStatus.Active) return null;

    const organization = await this.organizations.findById(user._organizationId);
    if (!organization || organization.status !== OrganizationStatus.Active) return null;

    const role = user._roleId ? await this.roles.findById(user._roleId) : null;

    return {
      firstName: user.firstName,
      ...(user.middleName ? { middleName: user.middleName } : {}),
      lastName: user.lastName,
      email: user.email,
      ...(role ? { roleName: role.name } : {}),
      isOwner: user.isOwner,
      _organizationId: organization._id.toHexString(),
      organizationName: organization.name,
      domain: organization.domain,
      permissions: effectivePermissions({
        domain: organization.domain,
        isOwner: user.isOwner,
        rolePermissions: role?.permissions ?? [],
      }),
      permissionsComputedDateTime: this.clock.now().toISOString(),
    };
  }
}
