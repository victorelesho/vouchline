import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalOwnerOnly } from '../../auth/access/internal-owner-only.decorator.js';
import type { SkipLimitPage } from '../../pagination/skip-limit.js';
import { SensitiveRoute } from '../../rate-limit/sensitive-route.decorator.js';
import type { MemberView } from '../users/member-view.js';
import { ChangeRoleDto, InviteMemberDto, TeamListQueryDto } from './dto/team.dto.js';
import { TeamService, type InvitationResult, type RoleView } from './team.service.js';

/** Invitation emails per owner in the account window, so a slip cannot flood anyone's inbox. */
const INVITATIONS_PER_OWNER = 20;

/** The Vouchline team. Every route is owner-only (README: "Team (owner only)"). */
@InternalOwnerOnly()
@Controller('team')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  list(@Req() request: Request, @Query() query: TeamListQueryDto): Promise<SkipLimitPage<MemberView>> {
    return this.team.list(request.user!, query);
  }

  @Get('roles')
  roles(): Promise<RoleView[]> {
    return this.team.listRoles();
  }

  /** R50 */
  @SensitiveRoute({ accountLimit: INVITATIONS_PER_OWNER, trackBy: 'user' })
  @Post('members')
  invite(@Req() request: Request, @Body() dto: InviteMemberDto): Promise<InvitationResult> {
    return this.team.invite(request.user!, dto);
  }

  /** R52 */
  @SensitiveRoute({ accountLimit: INVITATIONS_PER_OWNER, trackBy: 'user' })
  @Post('members/:id/invitation/resend')
  @HttpCode(200)
  resend(@Req() request: Request, @Param('id') id: string): Promise<{ invitationEmailSent: boolean }> {
    return this.team.resendInvitation(request.user!, id);
  }

  /** R52: removes an invitation that was never accepted. */
  @Post('members/:id/invitation/cancel')
  @HttpCode(204)
  async cancel(@Req() request: Request, @Param('id') id: string): Promise<void> {
    await this.team.cancelInvitation(request.user!, id);
  }

  /** R53, R55 */
  @Patch('members/:id/role')
  changeRole(
    @Req() request: Request,
    @Param('id') id: string,
    @Body() dto: ChangeRoleDto,
  ): Promise<MemberView> {
    return this.team.changeRole(request.user!, id, dto.roleCode);
  }

  /** R48, R54, R55 */
  @Post('members/:id/deactivate')
  @HttpCode(204)
  async deactivate(@Req() request: Request, @Param('id') id: string): Promise<void> {
    await this.team.deactivate(request.user!, id);
  }

  /** R53 */
  @Post('members/:id/reactivate')
  @HttpCode(204)
  async reactivate(@Req() request: Request, @Param('id') id: string): Promise<void> {
    await this.team.reactivate(request.user!, id);
  }
}
