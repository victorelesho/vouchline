import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import passport from 'passport';
import { ClockService } from '../../time/clock.service.js';
import { AccessService } from '../access/access.service.js';
import type { AuthenticatedUser, SessionAccess } from '../access/session-access.js';
import { PERMISSION_REFRESH_INTERVAL_SECONDS } from '../auth.constants.js';
import { SessionEndReason } from './session-end-reason.enum.js';
import { SessionEndedError } from './session-ended.error.js';

/**
 * Connects Passport to our sessions (backend.md 6.4, 6.14).
 *
 * - On sign-in the session stores only the user id (`passport.user`), plus a
 *   snapshot of display data and permissions with when it was computed.
 * - On every request Passport asks for the user. The snapshot answers it,
 *   until it is older than PERMISSION_REFRESH_INTERVAL_SECONDS. Then the
 *   user is reloaded, and the snapshot updated in place: the session id does
 *   not change. If the user is no longer active, the session ends.
 *
 * Passport is a process-wide singleton, so create this provider once per app.
 */
@Injectable()
export class SessionSerializer {
  constructor(
    private readonly access: AccessService,
    private readonly clock: ClockService,
  ) {
    // Three-argument handlers receive the request, which the refresh needs.
    passport.serializeUser(
      (
        req: Request,
        user: Express.User,
        done: (error: unknown, userId?: string) => void,
      ) => {
        req.session.access = user.access;
        req.session.signedInDateTime = this.clock.now().toISOString();
        done(null, user._userId);
      },
    );
    passport.deserializeUser(
      (
        req: Request,
        userId: string,
        done: (error: unknown, user?: Express.User) => void,
      ) => {
        this.restore(req, userId).then(
          (user) => done(null, user),
          (error: unknown) => done(error),
        );
      },
    );
  }

  private async restore(req: Request, userId: string): Promise<AuthenticatedUser> {
    const current = req.session.access;
    if (current && !this.isStale(current)) {
      return { _userId: userId, access: current };
    }

    const fresh = await this.access.load(userId);
    if (!fresh) {
      await new Promise<void>((resolve, reject) =>
        req.session.destroy((err) => (err ? reject(err) : resolve())),
      );
      throw new SessionEndedError(SessionEndReason.Deactivated);
    }

    // A password change or reset ends every session that is older than it. The
    // sessions are also ended directly at that moment; this is the safety net
    // for when that step could not finish (R47).
    const signedIn = req.session.signedInDateTime;
    if (signedIn && (await this.access.passwordChangedSince(userId, new Date(signedIn)))) {
      await new Promise<void>((resolve, reject) =>
        req.session.destroy((err) => (err ? reject(err) : resolve())),
      );
      throw new SessionEndedError(SessionEndReason.PasswordChanged);
    }

    req.session.access = fresh;
    return { _userId: userId, access: fresh };
  }

  private isStale(access: SessionAccess): boolean {
    const computed = Date.parse(access.permissionsComputedDateTime);
    if (Number.isNaN(computed)) return true;
    const ageSeconds = (this.clock.now().getTime() - computed) / 1000;
    return ageSeconds >= PERMISSION_REFRESH_INTERVAL_SECONDS;
  }
}
