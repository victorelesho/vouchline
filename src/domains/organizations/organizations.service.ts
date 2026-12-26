import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../../entities/domains/organizations/organization.schema.js';
import { User, type UserDocument } from '../../entities/domains/users/user.schema.js';
import { paginateBySkip, readSkipLimit, type SkipLimitPage } from '../../pagination/skip-limit.js';
import { readSort, searchFilter } from '../../pagination/search-sort.js';
import { ActivityService } from '../activity/activity.service.js';
import { notFound } from '../domain-errors.js';
import { toMemberView, type MemberView } from '../users/member-view.js';
import { UserLifecycleService } from '../users/user-lifecycle.service.js';
import type { InviteeProfileDto } from '../users/dto/invitee-profile.dto.js';
import type { CreateOrganizationDto, OrganizationListQueryDto } from './dto/organization.dto.js';

export interface OrganizationView {
  _id: string;
  name: string;
  domain: string;
  status: string;
  createdAt: Date;
  /** The one owner account, or `null` when its invitation was cancelled and not yet replaced. */
  owner: MemberView | null;
}

export interface OrganizationCreated {
  organization: OrganizationView;
  invitationEmailSent: boolean;
}

type OrganizationLean = Organization & { _id: Types.ObjectId; createdAt: Date };

/**
 * Investor and investee organizations and their single owner account (R56).
 * Only the Vouchline owner manages them, across organizations: the README
 * allows that, and every change is recorded in the activity history.
 * The Vouchline organization itself is never reachable from here.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    @InjectModel(Organization.name) private readonly organizations: Model<OrganizationDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly activity: ActivityService,
    private readonly lifecycle: UserLifecycleService,
  ) {}

  /** R56: the organization and its invited owner are created together, or not at all. */
  async create(actor: AuthenticatedUser, dto: CreateOrganizationDto): Promise<OrganizationCreated> {
    const organizationId = new Types.ObjectId();
    const { user, invitationEmailSent } = await this.lifecycle.invite({
      actor,
      profile: dto.owner,
      _organizationId: organizationId,
      isOwner: true,
      alsoInTransaction: async (session) => {
        await this.organizations.create(
          [{ _id: organizationId, name: dto.name, domain: dto.domain }],
          { session },
        );
        await this.activity.record(
          {
            _userId: new Types.ObjectId(actor._userId),
            _organizationId: new Types.ObjectId(actor.access._organizationId),
            action: ActivityAction.OrganizationCreated,
            _targetOrganizationId: organizationId,
          },
          session,
        );
      },
    });
    const organization = await this.organizations.findById(organizationId).lean<OrganizationLean>();
    return {
      organization: this.toView(organization!, toMemberView(user)),
      invitationEmailSent,
    };
  }

  async list(query: OrganizationListQueryDto): Promise<SkipLimitPage<OrganizationView>> {
    const { skip, limit } = readSkipLimit(query);
    const page = await paginateBySkip<OrganizationDocument, OrganizationLean>(this.organizations, {
      filter: {
        domain: query.domain
          ? query.domain
          : { $in: [OrganizationDomain.Investor, OrganizationDomain.Investee] },
        ...(query.status ? { status: query.status } : {}),
        ...searchFilter<OrganizationDocument>(['name'], query.search),
      },
      sort: readSort(query, { name: 'name', type: 'domain' }, { name: 1 }),
      collation: { locale: 'en', strength: 2 },
      skip,
      limit,
    });
    // One query for the owners of this page, not one per organization.
    const owners = await this.users
      .find({ _organizationId: { $in: page.items.map((o) => o._id) }, isOwner: true })
      .lean();
    const ownerByOrganization = new Map(owners.map((owner) => [owner._organizationId.toHexString(), owner]));
    return {
      ...page,
      items: page.items.map((organization) => {
        const owner = ownerByOrganization.get(organization._id.toHexString());
        return this.toView(organization, owner ? toMemberView(owner) : null);
      }),
    };
  }

  async get(id: string): Promise<OrganizationView> {
    const organization = await this.findOrganization(id);
    const owner = await this.users.findOne({ _organizationId: organization._id, isOwner: true }).lean();
    return this.toView(organization, owner ? toMemberView(owner) : null);
  }

  /** R56: replaces an owner whose invitation was cancelled. Refused while an owner account exists. */
  async inviteOwner(
    actor: AuthenticatedUser,
    id: string,
    profile: InviteeProfileDto,
  ): Promise<{ owner: MemberView; invitationEmailSent: boolean }> {
    const organization = await this.findOrganization(id);
    const { user, invitationEmailSent } = await this.lifecycle.invite({
      actor,
      profile,
      _organizationId: organization._id,
      isOwner: true,
    });
    return { owner: toMemberView(user), invitationEmailSent };
  }

  async resendOwnerInvitation(actor: AuthenticatedUser, id: string): Promise<{ invitationEmailSent: boolean }> {
    return { invitationEmailSent: await this.lifecycle.resendInvitation(actor, await this.findOwner(id)) };
  }

  async cancelOwnerInvitation(actor: AuthenticatedUser, id: string): Promise<void> {
    await this.lifecycle.cancelInvitation(actor, await this.findOwner(id));
  }

  async deactivateOwner(actor: AuthenticatedUser, id: string): Promise<void> {
    await this.lifecycle.deactivate(actor, await this.findOwner(id));
  }

  async reactivateOwner(actor: AuthenticatedUser, id: string): Promise<void> {
    await this.lifecycle.reactivate(actor, await this.findOwner(id));
  }

  /** An investor or investee organization, or "not found" for anything else, the Vouchline one included. */
  private async findOrganization(id: string): Promise<OrganizationLean> {
    if (!Types.ObjectId.isValid(id)) throw notFound();
    const organization = await this.organizations
      .findOne({
        _id: new Types.ObjectId(id),
        domain: { $in: [OrganizationDomain.Investor, OrganizationDomain.Investee] },
      })
      .lean<OrganizationLean>();
    if (!organization) throw notFound();
    return organization;
  }

  private async findOwner(id: string): Promise<UserDocument> {
    const organization = await this.findOrganization(id);
    const owner = await this.users.findOne({ _organizationId: organization._id, isOwner: true });
    if (!owner) throw notFound();
    return owner;
  }

  private toView(organization: OrganizationLean, owner: MemberView | null): OrganizationView {
    return {
      _id: organization._id.toHexString(),
      name: organization.name,
      domain: organization.domain,
      status: organization.status,
      createdAt: organization.createdAt,
      owner,
    };
  }
}
