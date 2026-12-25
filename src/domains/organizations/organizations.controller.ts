import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalOwnerOnly } from '../../auth/access/internal-owner-only.decorator.js';
import type { SkipLimitPage } from '../../pagination/skip-limit.js';
import { SensitiveRoute } from '../../rate-limit/sensitive-route.decorator.js';
import { InviteeProfileDto } from '../users/dto/invitee-profile.dto.js';
import type { MemberView } from '../users/member-view.js';
import { CreateOrganizationDto, OrganizationListQueryDto } from './dto/organization.dto.js';
import {
  OrganizationsService,
  type OrganizationCreated,
  type OrganizationView,
} from './organizations.service.js';

/** Invitation emails per owner in the account window, so a slip cannot flood anyone's inbox. */
const INVITATIONS_PER_OWNER = 20;

/** Investor and investee organizations. Every route is owner-only (README: "Manage organizations"). */
@InternalOwnerOnly()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  /** R56 */
  @SensitiveRoute({ accountLimit: INVITATIONS_PER_OWNER, trackBy: 'user' })
  @Post()
  create(@Req() request: Request, @Body() dto: CreateOrganizationDto): Promise<OrganizationCreated> {
    return this.organizations.create(request.user!, dto);
  }

  @Get()
  list(@Query() query: OrganizationListQueryDto): Promise<SkipLimitPage<OrganizationView>> {
    return this.organizations.list(query);
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<OrganizationView> {
    return this.organizations.get(id);
  }

  /** R56: a new owner invitation, only when the earlier one was cancelled. */
  @SensitiveRoute({ accountLimit: INVITATIONS_PER_OWNER, trackBy: 'user' })
  @Post(':id/owner')
  inviteOwner(
    @Req() request: Request,
    @Param('id') id: string,
    @Body() dto: InviteeProfileDto,
  ): Promise<{ owner: MemberView; invitationEmailSent: boolean }> {
    return this.organizations.inviteOwner(request.user!, id, dto);
  }

  /** R52 */
  @SensitiveRoute({ accountLimit: INVITATIONS_PER_OWNER, trackBy: 'user' })
  @Post(':id/owner/invitation/resend')
  @HttpCode(200)
  resend(@Req() request: Request, @Param('id') id: string): Promise<{ invitationEmailSent: boolean }> {
    return this.organizations.resendOwnerInvitation(request.user!, id);
  }

  /** R52: removes an owner invitation that was never accepted. */
  @Post(':id/owner/invitation/cancel')
  @HttpCode(204)
  async cancel(@Req() request: Request, @Param('id') id: string): Promise<void> {
    await this.organizations.cancelOwnerInvitation(request.user!, id);
  }

  /** R48, R56 */
  @Post(':id/owner/deactivate')
  @HttpCode(204)
  async deactivate(@Req() request: Request, @Param('id') id: string): Promise<void> {
    await this.organizations.deactivateOwner(request.user!, id);
  }

  /** R48, R56 */
  @Post(':id/owner/reactivate')
  @HttpCode(204)
  async reactivate(@Req() request: Request, @Param('id') id: string): Promise<void> {
    await this.organizations.reactivateOwner(request.user!, id);
  }
}
