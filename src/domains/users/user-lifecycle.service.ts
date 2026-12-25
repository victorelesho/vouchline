import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/access/session-access.js';
import { formatCodeForDisplay } from '../../auth/codes/code-generator.js';
import { OneTimeCodeService } from '../../auth/codes/one-time-code.service.js';
import { SessionEndReason } from '../../auth/session/session-end-reason.enum.js';
import { UserSessionStore } from '../../auth/session/user-session.store.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { TransactionService, type ClientSession } from '../../database/transaction.service.js';
import { invitationEmail } from '../../email/templates/account-emails.js';
import { EmailService } from '../../email/email.service.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import type { RoleDocument } from '../../entities/domains/roles/role.schema.js';
import { UserStatus } from '../../entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../../entities/domains/users/user.schema.js';
import { OneTimeCodePurpose } from '../../entities/otp/one-time-code-purpose.enum.js';
import { getWebOrigin } from '../../security/web-origin.js';
import { ActivityService } from '../activity/activity.service.js';
import { invalidState, ownerProtected, translateDuplicate } from '../domain-errors.js';
import type { InviteeProfileDto } from './dto/invitee-profile.dto.js';

export interface InviteInput {
  actor: AuthenticatedUser;
  profile: InviteeProfileDto;
  _organizationId: Types.ObjectId;
  _roleId?: Types.ObjectId;
  isOwner: boolean;
  /** More work that must be saved together with the invitation (creating the organization). */
  alsoInTransaction?: (session: ClientSession) => Promise<void>;
}

export interface InviteResult {
  user: UserDocument;
  /** False when the invitation was saved but the email could not be sent; the owner can resend. */
  invitationEmailSent: boolean;
}

/**
 * The owner's actions on people, shared by the team and the organization
 * routes so the rules cannot drift apart: invite, resend, cancel (R52),
 * change role (R53), deactivate and reactivate (R48, R54).
 *
 * Callers have already decided WHICH people the owner may act on (the team of
 * their own organization, or the owner account of an investor or investee
 * organization). This service applies the rules to the person it is given.
 *
 * Every change writes its activity record in the same transaction (R42).
 * Emails and ending sessions happen after the transaction commits.
 */
@Injectable()
export class UserLifecycleService {
  private readonly logger = new Logger(UserLifecycleService.name);

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly codes: OneTimeCodeService,
    private readonly transactions: TransactionService,
    private readonly activity: ActivityService,
    private readonly sessions: UserSessionStore,
    private readonly email: EmailService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** R43, R50, R56: creates an INVITED user with a code, then emails the invitation. */
  async invite(input: InviteInput): Promise<InviteResult> {
    const userId = new Types.ObjectId();
    const { profile } = input;
    let code: string;
    try {
      ({ code } = await this.codes.issue(userId, OneTimeCodePurpose.Invitation, async (session) => {
        await input.alsoInTransaction?.(session);
        await this.users.create(
          [
            {
              _id: userId,
              firstName: profile.firstName,
              ...(profile.middleName?.trim() ? { middleName: profile.middleName } : {}),
              lastName: profile.lastName,
              email: profile.email.trim().toLowerCase(),
              phoneNumber: profile.phoneNumber,
              _organizationId: input._organizationId,
              ...(input._roleId ? { _roleId: input._roleId } : {}),
              isOwner: input.isOwner,
              status: UserStatus.Invited,
            },
          ],
          { session },
        );
        await this.record(input.actor, ActivityAction.UserInvited, userId, input._organizationId, session);
      }));
    } catch (error) {
      throw translateDuplicate(error);
    }
    const user = await this.users.findById(userId);
    return { user: user!, invitationEmailSent: await this.sendInvitation(user!, code) };
  }

  /** R52: a new code (which cancels the earlier one) and a new email. Only while never accepted. */
  async resendInvitation(actor: AuthenticatedUser, target: UserDocument): Promise<boolean> {
    this.requireStatus(target, UserStatus.Invited, 'Only a pending invitation can be resent.');
    const { code } = await this.codes.issue(target._id, OneTimeCodePurpose.Invitation, async (session) => {
      // Checked again inside the transaction: the person may have accepted in the meantime.
      const stillPending = await this.users
        .exists({ _id: target._id, status: UserStatus.Invited })
        .session(session);
      if (!stillPending) throw invalidState('Only a pending invitation can be resent.');
      await this.record(actor, ActivityAction.InvitationResent, target._id, target._organizationId, session);
    });
    return this.sendInvitation(target, code);
  }

  /**
   * R52: cancelling an invitation that was never accepted removes the person
   * and their codes, so the email can be used again. Their history entries
   * stay and then show a removed invitation.
   */
  async cancelInvitation(actor: AuthenticatedUser, target: UserDocument): Promise<void> {
    await this.transactions.runTransaction(async (session) => {
      const removed = await this.users.deleteOne(
        { _id: target._id, status: UserStatus.Invited },
        { session },
      );
      if (removed.deletedCount !== 1) {
        throw invalidState('Only a pending invitation can be cancelled.');
      }
      await this.codes.deleteAllFor(target._id, session);
      await this.record(
        actor,
        ActivityAction.InvitationCancelled,
        target._id,
        target._organizationId,
        session,
      );
    });
  }

  /** R48, R54: ends the person's access, and their sessions at once. */
  async deactivate(actor: AuthenticatedUser, target: UserDocument): Promise<void> {
    await this.transactions.runTransaction(async (session) => {
      const result = await this.users.updateOne(
        { _id: target._id, status: UserStatus.Active },
        { status: UserStatus.Deactivated },
        { session },
      );
      if (result.modifiedCount !== 1) throw invalidState('Only an active user can be deactivated.');
      await this.record(
        actor,
        ActivityAction.UserDeactivated,
        target._id,
        target._organizationId,
        session,
      );
    });
    try {
      await this.sessions.endUserSessions(target._id.toHexString(), SessionEndReason.Deactivated);
    } catch {
      // The permission refresh ends any session of an inactive user within minutes.
      this.logger.error('Could not end the sessions of a deactivated user right away.');
    }
  }

  /** R53: the person can sign in again with the password they already have. */
  async reactivate(actor: AuthenticatedUser, target: UserDocument): Promise<void> {
    await this.transactions.runTransaction(async (session) => {
      const result = await this.users.updateOne(
        { _id: target._id, status: UserStatus.Deactivated },
        { status: UserStatus.Active },
        { session },
      );
      if (result.modifiedCount !== 1) {
        throw invalidState('Only a deactivated user can be reactivated.');
      }
      await this.record(
        actor,
        ActivityAction.UserReactivated,
        target._id,
        target._organizationId,
        session,
      );
    });
  }

  /**
   * R53, R55: changes the role of a team member. It takes effect at the next
   * permission refresh, within a few minutes, without a new invitation.
   * Returns false when the person already had this role.
   */
  async changeRole(actor: AuthenticatedUser, target: UserDocument, role: RoleDocument): Promise<boolean> {
    return this.transactions.runTransaction(async (session) => {
      // The filter itself says "not already this role", so a no-op is detected
      // atomically. (modifiedCount cannot be used: Mongoose always updates `updatedAt`.)
      const result = await this.users.updateOne(
        { _id: target._id, isOwner: false, _roleId: { $ne: role._id } },
        { _roleId: role._id },
        { session },
      );
      if (result.matchedCount === 1) {
        await this.record(actor, ActivityAction.RoleChanged, target._id, target._organizationId, session);
        return true;
      }
      // Nothing matched: either the owner (protected) or already this role.
      const isOwner = await this.users.exists({ _id: target._id, isOwner: true }).session(session);
      if (isOwner) throw ownerProtected();
      return false;
    });
  }

  private requireStatus(target: UserDocument, status: UserStatus, message: string): void {
    if (target.status !== status) throw invalidState(message);
  }

  private record(
    actor: AuthenticatedUser,
    action: ActivityAction,
    targetUserId: Types.ObjectId,
    targetOrganizationId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    return this.activity.record(
      {
        _userId: new Types.ObjectId(actor._userId),
        _organizationId: new Types.ObjectId(actor.access._organizationId),
        action,
        _targetUserId: targetUserId,
        _targetOrganizationId: targetOrganizationId,
      },
      session,
    );
  }

  private async sendInvitation(user: UserDocument, code: string): Promise<boolean> {
    try {
      await this.email.send(
        invitationEmail({
          to: user.email,
          firstName: user.firstName,
          displayCode: formatCodeForDisplay(code, OneTimeCodePurpose.Invitation),
          webOrigin: getWebOrigin(this.config),
        }),
      );
      return true;
    } catch (error) {
      this.logger.warn(
        `Invitation email could not be sent (${error instanceof Error ? error.name : 'unknown error'}).`,
      );
      return false;
    }
  }
}
