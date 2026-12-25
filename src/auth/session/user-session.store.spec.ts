import { randomUUID } from 'node:crypto';
import type { SessionData } from 'express-session';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SessionEndReason } from './session-end-reason.enum.js';
import { SessionEndedError } from './session-ended.error.js';
import { UserSessionStore } from './user-session.store.js';

/**
 * Runs against the Redis on this machine (standalone). Every key is under a
 * random per-run prefix and only those keys are ever deleted; nothing is
 * flushed. See CLAUDE.md sec. 3 and the testing policy.
 */
const TEST_REDIS = { host: '127.0.0.1', port: 6379 };
const TTL_SECONDS = 600;

function sessionFor(userId?: string): SessionData {
  return {
    cookie: { originalMaxAge: TTL_SECONDS * 1000 },
    ...(userId ? { passport: { user: userId } } : {}),
  } as SessionData;
}

describe('UserSessionStore (backend.md 6.4)', () => {
  let redis: Redis;
  const keyPrefix = `test-${randomUUID()}:`;

  const storeWithLimit = (limit: number) =>
    new UserSessionStore({
      client: redis,
      ttlSeconds: TTL_SECONDS,
      maxSessionsPerUser: limit,
      keyPrefix,
    });

  const save = (store: UserSessionStore, sid: string, userId?: string) =>
    new Promise<void>((resolve, reject) => {
      void store.set(sid, sessionFor(userId), (err) =>
        err ? reject(err) : resolve(),
      );
    });

  const read = (store: UserSessionStore, sid: string) =>
    new Promise<{ error?: unknown; data?: unknown }>((resolve) => {
      void store.get(sid, (error, data) => resolve({ error, data }));
    });

  const remove = (store: UserSessionStore, sid: string) =>
    new Promise<void>((resolve, reject) => {
      void store.destroy(sid, (err) => (err ? reject(err) : resolve()));
    });

  async function deleteOwnKeys() {
    const stream = redis.scanStream({ match: `${keyPrefix}*`, count: 100 });
    for await (const keys of stream) {
      if ((keys as string[]).length > 0) await redis.del(...(keys as string[]));
    }
  }

  beforeAll(async () => {
    redis = new Redis({ ...TEST_REDIS, maxRetriesPerRequest: 1 });
    await redis.ping();
  });

  afterEach(deleteOwnKeys);

  afterAll(async () => {
    await deleteOwnKeys();
    redis.disconnect();
  });

  for (const limit of [1, 3]) {
    describe(`limit of ${limit}`, () => {
      it('simultaneous sign-ins never leave more sessions than the limit', async () => {
        const store = storeWithLimit(limit);
        const sids = Array.from({ length: 12 }, () => randomUUID());
        await Promise.all(sids.map((sid) => save(store, sid, 'user-1')));
        expect(await store.countUserSessions('user-1')).toBe(limit);
      });

      it('ends the oldest sessions first and tells them why', async () => {
        const store = storeWithLimit(limit);
        const sids = Array.from({ length: limit + 2 }, () => randomUUID());
        for (const sid of sids) await save(store, sid, 'user-2');

        const ended = sids.slice(0, 2);
        const kept = sids.slice(2);
        for (const sid of ended) {
          const { error } = await read(store, sid);
          expect(error).toBeInstanceOf(SessionEndedError);
          expect((error as SessionEndedError).reason).toBe(
            SessionEndReason.SignedInElsewhere,
          );
        }
        for (const sid of kept) {
          const { error, data } = await read(store, sid);
          expect(error).toBeNull();
          expect(data).toBeTruthy();
        }
      });

      it('expired sessions do not count towards the limit', async () => {
        const store = storeWithLimit(limit);
        const first = Array.from({ length: limit }, () => randomUUID());
        for (const sid of first) await save(store, sid, 'user-3');
        // Simulate expiry by removing the session keys, as Redis would.
        await redis.del(...first.map((sid) => `${keyPrefix}sess:${sid}`));

        const fresh = randomUUID();
        await save(store, fresh, 'user-3');

        expect(await store.countUserSessions('user-3')).toBe(1);
        const { data } = await read(store, fresh);
        expect(data).toBeTruthy();
        // Expired sessions were never ended by the server, so no marker.
        const { error } = await read(store, first[0]);
        expect(error).toBeUndefined();
      });
    });
  }

  it('sessions of different users never count against each other', async () => {
    const store = storeWithLimit(1);
    await save(store, 'a-session', 'user-a');
    await save(store, 'b-session', 'user-b');
    expect(await store.countUserSessions('user-a')).toBe(1);
    expect(await store.countUserSessions('user-b')).toBe(1);
  });

  it('saving an existing session again does not end any other session', async () => {
    const store = storeWithLimit(2);
    await save(store, 's1', 'user-4');
    await save(store, 's2', 'user-4');
    await save(store, 's2', 'user-4');
    await save(store, 's1', 'user-4');
    expect(await store.countUserSessions('user-4')).toBe(2);
  });

  it('anonymous sessions are stored but never counted or limited', async () => {
    const store = storeWithLimit(1);
    await save(store, 'anon-1');
    await save(store, 'anon-2');
    const { data } = await read(store, 'anon-1');
    expect(data).toBeTruthy();
  });

  it('logout removes the session from the count and leaves no marker', async () => {
    const store = storeWithLimit(1);
    await save(store, 'logout-1', 'user-5');
    await remove(store, 'logout-1');
    expect(await store.countUserSessions('user-5')).toBe(0);
    const { error, data } = await read(store, 'logout-1');
    expect(error).toBeUndefined();
    expect(data).toBeUndefined();
    // The freed slot lets the next sign-in through without ending anything.
    await save(store, 'logout-2', 'user-5');
    expect(await store.countUserSessions('user-5')).toBe(1);
  });

  it('R47: a password change ends all other sessions and keeps the current one', async () => {
    const store = storeWithLimit(3);
    await save(store, 'keep', 'user-6');
    await save(store, 'other-1', 'user-6');
    await save(store, 'other-2', 'user-6');

    const ended = await store.endUserSessions(
      'user-6',
      SessionEndReason.PasswordChanged,
      'keep',
    );

    expect(ended).toBe(2);
    expect((await read(store, 'keep')).data).toBeTruthy();
    const { error } = await read(store, 'other-1');
    expect((error as SessionEndedError).reason).toBe(
      SessionEndReason.PasswordChanged,
    );
    expect(await store.countUserSessions('user-6')).toBe(1);
  });

  it('R47 and R48: a password reset or deactivation ends all of the sessions', async () => {
    const store = storeWithLimit(3);
    await save(store, 'x1', 'user-7');
    await save(store, 'x2', 'user-7');

    const ended = await store.endUserSessions(
      'user-7',
      SessionEndReason.Deactivated,
    );

    expect(ended).toBe(2);
    expect(await store.countUserSessions('user-7')).toBe(0);
    const { error } = await read(store, 'x1');
    expect((error as SessionEndedError).reason).toBe(
      SessionEndReason.Deactivated,
    );
  });

  it('ending sessions of a user with none is harmless', async () => {
    const store = storeWithLimit(3);
    expect(
      await store.endUserSessions('nobody', SessionEndReason.Deactivated),
    ).toBe(0);
  });
});
