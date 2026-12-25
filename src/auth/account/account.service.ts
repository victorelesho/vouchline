import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import { ActivityService } from '../../domains/activity/activity.service.js';
import { TransactionService } from '../../database/transaction.service.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import { OrganizationStatus } from '../../entities/domains/organizations/organization-status.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../../entities/domains/organizations/organization.schema.js';
import { UserStatus } from '../../entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../../entities/domains/users/user.schema.js';
import { OneTimeCodePurpose } from '../../entities/otp/one-time-code-purpose.enum.js';
import { EmailService } from '../../email/email.service.js';
import {
  passwordChangedEmail,
  passwordResetEmail,
} from '../../email/templates/account-emails.js';
import { getWebOrigin } from '../../security/web-origin.js';
import { ClockService } from '../../time/clock.service.js';
import { AuthErrorCode } from '../auth.constants.js';
import { formatCodeForDisplay } from '../codes/code-generator.js';
import { OneTimeCodeService } from '../codes/one-time-code.service.js';
import { PasswordHasher } from '../password/password-hasher.js';
import { SessionEndReason } from '../session/session-end-reason.enum.js';
import { UserSessionStore } from '../session/user-session.store.js';
import type {
  AcceptInvitationDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
} from './dto/account.dto.js';

/** Thrown inside a transaction to undo it when its one-time code was already used. */
class CodeAlreadyUsedError extends Error {}

/** Thrown inside a transaction to undo it when another request changed the password first. */
class PasswordChangedMeanwhileError extends Error {}

@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Organization.name)
    private readonly organizations: Model<OrganizationDocument>,
    private readonly codes: OneTimeCodeService,
    private readonly passwords: PasswordHasher,
    private readonly transactions: TransactionService,
    private readonly activity: ActivityService,
    private readonly sessions: UserSessionStore,
    private readonly email: EmailService,
    private readonly clock: ClockService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /**
   * R43, R51, R52: the invited person enters the emailed code and chooses a
   * password. The account becomes ACTIVE; they sign in as a separate step.
   */
  async acceptInvitation(dto: AcceptInvitationDto): Promise<void> {
    const user = await this.findUserInActiveOrganization(dto.email, UserStatus.Invited);
    if (!user) return this.refuseCode(dto.code);
    const claim = await this.codes.claim(user._id, OneTimeCodePurpose.Invitation, dto.code);
    if (!claim) throw this.invalidCode();

    const passwordHash = await this.passwords.hash(dto.password);
    try {
      await this.transactions.runTransaction(async (session) => {
        if (!(await this.codes.consume(claim, session))) throw new CodeAlreadyUsedError();
        const result = await this.users.updateOne(
          { _id: user._id, status: UserStatus.Invited },
          { passwordHash, status: UserStatus.Active, passwordChangedDateTime: this.clock.now() },
          { session },
        );
        if (result.modifiedCount !== 1) throw new CodeAlreadyUsedError();
        await this.activity.record(
          {
            _userId: user._id,
            _organizationId: user._organizationId,
            action: ActivityAction.InvitationAccepted,
          },
          session,
        );
      });
    } catch (error) {
      if (error instanceof CodeAlreadyUsedError) throw this.invalidCode();
      throw error;
    }
  }

  /**
   * R44, R45: sends a reset code if the account can use one. The caller always
   * gets the same answer. The email is sent without waiting for the mail
   * server, so a slow send cannot tell an existing account from an unknown one.
   */
  async requestPasswordReset(dto: ForgotPasswordDto): Promise<void> {
    const user = await this.findUserInActiveOrganization(dto.email, UserStatus.Active);
    if (!user) {
      // Do the same amount of hashing work as the real path.
      await this.codes.spendTime(dto.email);
      return;
    }
    const { code } = await this.codes.issue(user._id, OneTimeCodePurpose.PasswordReset);
    const message = passwordResetEmail({
      to: user.email,
      firstName: user.firstName,
      displayCode: formatCodeForDisplay(code, OneTimeCodePurpose.PasswordReset),
      webOrigin: getWebOrigin(this.config),
    });
    void this.email.send(message).catch((error: unknown) => {
      this.logger.warn(`Password reset email could not be sent (${errorName(error)}).`);
    });
  }

  /**
   * R44, R45, R47, R48: sets a new password with the emailed code, ends every
   * session of the user and tells them by email. It does not sign anyone in.
   */
  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const user = await this.findUserInActiveOrganization(dto.email, UserStatus.Active);
    if (!user) return this.refuseCode(dto.code);
    const claim = await this.codes.claim(user._id, OneTimeCodePurpose.PasswordReset, dto.code);
    if (!claim) throw this.invalidCode();

    const passwordHash = await this.passwords.hash(dto.password);
    try {
      await this.transactions.runTransaction(async (session) => {
        if (!(await this.codes.consume(claim, session))) throw new CodeAlreadyUsedError();
        const result = await this.users.updateOne(
          { _id: user._id, status: UserStatus.Active },
          { passwordHash, passwordChangedDateTime: this.clock.now() },
          { session },
        );
        if (result.modifiedCount !== 1) throw new CodeAlreadyUsedError();
        await this.activity.record(
          {
            _userId: user._id,
            _organizationId: user._organizationId,
            action: ActivityAction.PasswordReset,
          },
          session,
        );
      });
    } catch (error) {
      if (error instanceof CodeAlreadyUsedError) throw this.invalidCode();
      throw error;
    }

    await this.endSessions(user._id, SessionEndReason.PasswordReset);
    await this.notifyPasswordChanged(user, 'reset');
  }

  /**
   * R46, R47, R48: a signed-in user changes their password by giving the
   * current one. `renewSession` gives this browser a fresh session id (the
   * sign-in state changed) and returns it; every other session is then ended.
   */
  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    renewSession: () => Promise<string>,
  ): Promise<void> {
    const user = await this.users.findById(userId).select('+passwordHash');
    if (!user?.passwordHash || user.status !== UserStatus.Active) {
      throw this.invalidCurrentPassword();
    }
    if (!(await this.passwords.verify(dto.currentPassword, user.passwordHash))) {
      throw this.invalidCurrentPassword();
    }

    const verifiedHash = user.passwordHash;
    const passwordHash = await this.passwords.hash(dto.newPassword);
    try {
      await this.transactions.runTransaction(async (session) => {
        // Only succeeds while the password is still the one just checked, so two
        // simultaneous changes cannot both win (CLAUDE.md sec. 5.2).
        const result = await this.users.updateOne(
          { _id: user._id, passwordHash: verifiedHash },
          { passwordHash, passwordChangedDateTime: this.clock.now() },
          { session },
        );
        if (result.modifiedCount !== 1) throw new PasswordChangedMeanwhileError();
        await this.activity.record(
          {
            _userId: user._id,
            _organizationId: user._organizationId,
            action: ActivityAction.PasswordChanged,
          },
          session,
        );
      });
    } catch (error) {
      if (error instanceof PasswordChangedMeanwhileError) {
        throw new ConflictException({
          statusCode: 409,
          code: AuthErrorCode.PasswordChangeConflict,
          message: 'Your password was changed at the same time. Please try again.',
        });
      }
      throw error;
    }

    const newSessionId = await renewSession();
    await this.endSessions(user._id, SessionEndReason.PasswordChanged, newSessionId);
    await this.notifyPasswordChanged(user, 'changed');
  }

  /** Looks the user up by email, only if they have the status and their organization is active. */
  private async findUserInActiveOrganization(
    email: string,
    status: UserStatus,
  ): Promise<UserDocument | null> {
    const user = await this.users.findOne({ email: email.trim().toLowerCase() });
    if (!user || user.status !== status) return null;
    const organization = await this.organizations.findById(user._organizationId);
    return organization?.status === OrganizationStatus.Active ? user : null;
  }

  /** Spends the time a real check would, then gives the one standard answer. */
  private async refuseCode(submitted: string): Promise<never> {
    await this.codes.spendTime(submitted);
    throw this.invalidCode();
  }

  /**
   * The password is already changed when this runs. If Redis fails here the
   * request still succeeds; the sessions are then ended by the safety net in
   * the session refresh (session.serializer.ts) within a few minutes.
   */
  private async endSessions(
    userId: Types.ObjectId,
    reason: SessionEndReason,
    exceptSessionId?: string,
  ): Promise<void> {
    try {
      await this.sessions.endUserSessions(userId.toHexString(), reason, exceptSessionId);
    } catch (error) {
      this.logger.error(`Could not end sessions after a password change (${errorName(error)}).`);
    }
  }

  private async notifyPasswordChanged(user: UserDocument, how: 'changed' | 'reset'): Promise<void> {
    try {
      await this.email.send(passwordChangedEmail({ to: user.email, firstName: user.firstName, how }));
    } catch (error) {
      this.logger.warn(`Password change email could not be sent (${errorName(error)}).`);
    }
  }

  private invalidCode(): BadRequestException {
    return new BadRequestException({
      statusCode: 400,
      code: AuthErrorCode.InvalidOrExpiredCode,
      message: 'This code is not valid or has expired.',
    });
  }

  private invalidCurrentPassword(): BadRequestException {
    return new BadRequestException({
      statusCode: 400,
      code: AuthErrorCode.InvalidCurrentPassword,
      message: 'The current password is not correct.',
    });
  }
}

/** The kind of error only: messages from other systems can contain addresses. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error';
}
