import RedisStore from 'connect-redis';
import type { SessionData } from 'express-session';
import type { Redis } from 'ioredis';
import { SessionEndReason } from './session-end-reason.enum.js';
import { SessionEndedError } from './session-ended.error.js';
import {
  DESTROY_SESSION,
  END_USER_SESSIONS,
  SAVE_USER_SESSION,
} from './session-scripts.js';

// Same shape as express-session's own store callbacks.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Callback = (err?: any, data?: any) => void;

export interface UserSessionStoreOptions {
  client: Redis;
  /** Sessions end this many seconds after their last activity. */
  ttlSeconds: number;
  /** Most sessions one user may hold at once (a session is a device). */
  maxSessionsPerUser: number;
  /** Key prefix, so tests and apps never share keys. Default `vouchline:`. */
  keyPrefix?: string;
}

/**
 * `connect-redis` plus a per-user session index and the session limit.
 *
 * `connect-redis` 7 keeps no index of a user's sessions, so this subclass
 * writes sessions through atomic Lua scripts (session-scripts.ts) that update
 * the index and enforce the limit in the same step. The session id lives in
 * `passport.user` once a user is signed in (Passport's serialized user id).
 */
export class UserSessionStore extends RedisStore {
  private readonly redis: Redis;
  private readonly ttlSeconds: number;
  private readonly maxSessionsPerUser: number;
  private readonly sessionPrefix: string;
  private readonly indexPrefix: string;
  private readonly endedPrefix: string;

  constructor(options: UserSessionStoreOptions) {
    const keyPrefix = options.keyPrefix ?? 'vouchline:';
    super({
      client: options.client,
      prefix: `${keyPrefix}sess:`,
      ttl: options.ttlSeconds,
    });
    this.redis = options.client;
    this.ttlSeconds = options.ttlSeconds;
    this.maxSessionsPerUser = options.maxSessionsPerUser;
    this.sessionPrefix = `${keyPrefix}sess:`;
    this.indexPrefix = `${keyPrefix}user-sessions:`;
    this.endedPrefix = `${keyPrefix}ended:`;
  }

  /** Reads the session. If the server ended it, fails with SessionEndedError. */
  override async get(sid: string, callback?: Callback): Promise<void> {
    const done = callback ?? (() => undefined);
    try {
      const raw = await this.redis.get(this.sessionPrefix + sid);
      if (raw) {
        done(null, JSON.parse(raw));
        return;
      }
      const reason = await this.redis.get(this.endedPrefix + sid);
      if (reason) {
        done(new SessionEndedError(reason as SessionEndReason));
        return;
      }
      done();
    } catch (error) {
      done(error);
    }
  }

  override async set(
    sid: string,
    session: SessionData,
    callback?: Callback,
  ): Promise<void> {
    const done = callback ?? (() => undefined);
    try {
      const userId = this.userIdOf(session);
      const json = JSON.stringify(session);
      if (userId === undefined) {
        await this.redis.set(this.sessionPrefix + sid, json, 'EX', this.ttlSeconds);
      } else {
        await this.redis.eval(
          SAVE_USER_SESSION,
          2,
          this.sessionPrefix + sid,
          this.indexPrefix + userId,
          sid,
          json,
          this.ttlSeconds,
          this.maxSessionsPerUser,
          this.sessionPrefix,
          this.endedPrefix,
          SessionEndReason.SignedInElsewhere,
        );
      }
      done();
    } catch (error) {
      done(error);
    }
  }

  override async destroy(sid: string, callback?: Callback): Promise<void> {
    const done = callback ?? (() => undefined);
    try {
      await this.redis.eval(
        DESTROY_SESSION,
        1,
        this.sessionPrefix + sid,
        sid,
        this.indexPrefix,
      );
      done();
    } catch (error) {
      done(error);
    }
  }

  /**
   * Ends all of a user's sessions, except `exceptSid` when given. Used on
   * password change (keeps the current one), password reset and deactivation.
   */
  async endUserSessions(
    userId: string,
    reason: SessionEndReason,
    exceptSid?: string,
  ): Promise<number> {
    const ended = await this.redis.eval(
      END_USER_SESSIONS,
      1,
      this.indexPrefix + userId,
      exceptSid ?? '',
      this.sessionPrefix,
      this.endedPrefix,
      reason,
      this.ttlSeconds,
    );
    return Number(ended);
  }

  /** Number of live sessions the user holds right now (expired ones excluded). */
  async countUserSessions(userId: string): Promise<number> {
    const sids = await this.redis.zrange(this.indexPrefix + userId, 0, -1);
    let live = 0;
    for (const sid of sids) {
      if ((await this.redis.exists(this.sessionPrefix + sid)) === 1) live += 1;
    }
    return live;
  }

  private userIdOf(session: SessionData): string | undefined {
    const user = (session as { passport?: { user?: unknown } }).passport?.user;
    return typeof user === 'string' ? user : undefined;
  }
}
