import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import session from 'express-session';
import passport from 'passport';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { AuthErrorCode, SESSION_COOKIE_NAME } from '../auth.constants.js';
import { SessionEndReason } from './session-end-reason.enum.js';
import { SessionEndedError } from './session-ended.error.js';
import { sessionCookieOptions } from './session-cookie.js';
import { UserSessionStore } from './user-session.store.js';

/**
 * Sets up cookie sessions and Passport on the app: the session cookie, the
 * Redis-backed store, and the clean 401 answer for a session the server ended.
 * Call it once, before routes are registered.
 */
export function configureSession(app: INestApplication): void {
  const config = app.get(ConfigService<EnvironmentVariables, true>);
  const store = app.get(UserSessionStore);
  const cookieOptions = sessionCookieOptions(config);
  const ttlSeconds = config.get('SESSION_TTL_SECONDS', { infer: true });

  // The API sits behind the host's TLS proxy; trust it for secure cookies.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  app.use(
    session({
      name: SESSION_COOKIE_NAME,
      secret: config.get('SESSION_SECRET', { infer: true }),
      store,
      resave: false,
      // Nothing is stored for visitors who never sign in.
      saveUninitialized: false,
      // Activity keeps the session alive (sliding lifetime).
      rolling: true,
      cookie: { ...cookieOptions, maxAge: ttlSeconds * 1000 },
    }),
  );
  app.use(passport.initialize());
  app.use(passport.session());
  app.use(endedSessionHandler(cookieOptions));
}

/**
 * Turns a session the server ended into a 401 with a machine-readable code,
 * and clears the stale cookie so the next sign-in starts clean. Anything else
 * is passed on.
 */
function endedSessionHandler(cookieOptions: ReturnType<typeof sessionCookieOptions>) {
  return (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (!(error instanceof SessionEndedError)) return next(error);
    res.clearCookie(SESSION_COOKIE_NAME, cookieOptions);
    const signedInElsewhere = error.reason === SessionEndReason.SignedInElsewhere;
    res.status(401).json({
      statusCode: 401,
      code: signedInElsewhere
        ? AuthErrorCode.SessionSignedInElsewhere
        : AuthErrorCode.SessionEnded,
      message: signedInElsewhere
        ? 'You were signed out because your account signed in on another device.'
        : 'Your session has ended. Please sign in again.',
    });
  };
}
