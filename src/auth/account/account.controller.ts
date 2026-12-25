import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { SensitiveRoute } from '../../rate-limit/sensitive-route.decorator.js';
import { AuthService, type SessionView } from '../auth.service.js';
import { SessionAuthGuard } from '../session-auth.guard.js';
import { AccountService } from './account.service.js';
import {
  AcceptInvitationDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
} from './dto/account.dto.js';

/** Forgot password: 3 requests per email in the account window, so nobody can flood a person's inbox. */
const FORGOT_PASSWORD_LIMIT_PER_ACCOUNT = 3;

/** Changing a password needs the current one, so guesses by a hijacked session are limited per user. */
const CHANGE_PASSWORD_LIMIT_PER_USER = 5;

@Controller('auth')
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly auth: AuthService,
  ) {}

  /** R43, R52: sets the first password with the emailed code. The person signs in afterwards. */
  @SensitiveRoute()
  @Post('invitation/accept')
  @HttpCode(204)
  async acceptInvitation(@Body() dto: AcceptInvitationDto): Promise<void> {
    await this.account.acceptInvitation(dto);
  }

  /** R44: the answer is the same whether or not the account exists. */
  @SensitiveRoute({ accountLimit: FORGOT_PASSWORD_LIMIT_PER_ACCOUNT })
  @Post('password/forgot')
  @HttpCode(202)
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<{ message: string }> {
    await this.account.requestPasswordReset(dto);
    return { message: 'If an account exists for this email, a code has been sent.' };
  }

  /** R44, R45, R47: sets a new password with the emailed code and ends every session. */
  @SensitiveRoute()
  @Post('password/reset')
  @HttpCode(204)
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.account.resetPassword(dto);
  }

  /** R46, R47: changes the password of the signed-in user and ends their other sessions. */
  @UseGuards(SessionAuthGuard)
  @SensitiveRoute({ accountLimit: CHANGE_PASSWORD_LIMIT_PER_USER, trackBy: 'user' })
  @Post('password/change')
  @HttpCode(200)
  async changePassword(
    @Req() request: Request,
    @Body() dto: ChangePasswordDto,
  ): Promise<SessionView> {
    const user = request.user!;
    // Signing in again regenerates the session id (the sign-in state changed).
    const renewSession = async (): Promise<string> => {
      await new Promise<void>((resolve, reject) =>
        request.logIn(user, (error) => (error ? reject(error) : resolve())),
      );
      return request.sessionID;
    };
    await this.account.changePassword(user._userId, dto, renewSession);
    return this.auth.toSessionView(user);
  }
}
