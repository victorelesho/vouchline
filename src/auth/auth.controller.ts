import {
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { ActivityService } from '../domains/activity/activity.service.js';
import { ActivityAction } from '../entities/domains/activity/activity-action.enum.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { SensitiveRoute } from '../rate-limit/sensitive-route.decorator.js';
import { AuthService, type SessionView } from './auth.service.js';
import { SESSION_COOKIE_NAME } from './auth.constants.js';
import { LocalAuthGuard } from './local-auth.guard.js';
import { sessionCookieOptions } from './session/session-cookie.js';
import { SessionAuthGuard } from './session-auth.guard.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly activity: ActivityService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /**
   * The guard checks the credentials (the body is read by passport-local, so a
   * non-string value is rejected inside the service). Then `req.logIn` creates
   * the session: it gets a new id, and the store enforces the session limit.
   */
  @SensitiveRoute()
  @UseGuards(LocalAuthGuard)
  @Post('login')
  @HttpCode(200)
  async login(@Req() request: Request): Promise<SessionView> {
    const user = request.user!;
    // The record comes first: if it cannot be saved, no session is created (R42).
    await this.activity.record({
      _userId: new Types.ObjectId(user._userId),
      _organizationId: new Types.ObjectId(user.access._organizationId),
      action: ActivityAction.SignIn,
    });
    await new Promise<void>((resolve, reject) =>
      request.logIn(user, (error) => (error ? reject(error) : resolve())),
    );
    return this.auth.toSessionView(user);
  }

  /** Destroys this session (so the store can drop it from the user's count). */
  @UseGuards(SessionAuthGuard)
  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await new Promise<void>((resolve, reject) =>
      request.session.destroy((error) => (error ? reject(error) : resolve())),
    );
    response.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions(this.config));
  }

  /** Who is signed in, for clients to restore their display after a reload. */
  @UseGuards(SessionAuthGuard)
  @Get('session')
  session(@Req() request: Request): SessionView {
    return this.auth.toSessionView(request.user!);
  }
}
