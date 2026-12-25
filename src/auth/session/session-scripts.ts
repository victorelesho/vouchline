/**
 * Lua scripts for the session store. Each runs atomically on the Redis server,
 * so simultaneous sign-ins on different API instances can never leave a user
 * with more sessions than the limit (CLAUDE.md sec. 5.1, 5.2).
 *
 * Scripts read keys built from ARGV prefixes, which needs a standalone Redis
 * (not cluster mode). Keep the Redis deployment standalone.
 *
 * ARGV prefixes: sessionPrefix, indexPrefix, endedPrefix.
 */

/**
 * Save a session. A brand-new session of a signed-in user first ends the
 * oldest sessions until the new one fits under the limit.
 *
 * KEYS[1] sessionKey, KEYS[2] indexKey
 * ARGV: 1 sid, 2 json, 3 ttlSeconds, 4 limit, 5 sessionPrefix,
 *       6 endedPrefix, 7 endedReason
 * Returns the number of sessions ended.
 */
export const SAVE_USER_SESSION = `
if redis.call('ZSCORE', KEYS[2], ARGV[1]) then
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  return 0
end
local members = redis.call('ZRANGE', KEYS[2], 0, -1)
for _, member in ipairs(members) do
  if redis.call('EXISTS', ARGV[5] .. member) == 0 then
    redis.call('ZREM', KEYS[2], member)
  end
end
local limit = tonumber(ARGV[4])
local count = redis.call('ZCARD', KEYS[2])
local ended = 0
while count >= limit do
  local oldest = redis.call('ZRANGE', KEYS[2], 0, 0)[1]
  redis.call('DEL', ARGV[5] .. oldest)
  redis.call('SET', ARGV[6] .. oldest, ARGV[7], 'EX', ARGV[3])
  redis.call('ZREM', KEYS[2], oldest)
  count = count - 1
  ended = ended + 1
end
local now = redis.call('TIME')
local score = now[1] * 1000 + math.floor(now[2] / 1000)
local newest = redis.call('ZREVRANGE', KEYS[2], 0, 0, 'WITHSCORES')
if newest[2] and tonumber(newest[2]) >= score then
  score = tonumber(newest[2]) + 1
end
redis.call('ZADD', KEYS[2], score, ARGV[1])
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return ended
`;

/**
 * Delete a session and remove it from its owner's index.
 *
 * KEYS[1] sessionKey
 * ARGV: 1 sid, 2 indexPrefix
 */
export const DESTROY_SESSION = `
local raw = redis.call('GET', KEYS[1])
if raw then
  local ok, data = pcall(cjson.decode, raw)
  if ok and type(data) == 'table' and type(data.passport) == 'table'
     and type(data.passport.user) == 'string' then
    redis.call('ZREM', ARGV[2] .. data.passport.user, ARGV[1])
  end
end
redis.call('DEL', KEYS[1])
return 1
`;

/**
 * End all of a user's sessions, optionally keeping one, and leave a marker so
 * each ended session's next request learns why.
 *
 * KEYS[1] indexKey
 * ARGV: 1 exceptSid ('' for none), 2 sessionPrefix, 3 endedPrefix,
 *       4 endedReason, 5 markerTtlSeconds
 * Returns the number of sessions ended.
 */
export const END_USER_SESSIONS = `
local members = redis.call('ZRANGE', KEYS[1], 0, -1)
local ended = 0
for _, member in ipairs(members) do
  if member ~= ARGV[1] then
    if redis.call('DEL', ARGV[2] .. member) == 1 then
      redis.call('SET', ARGV[3] .. member, ARGV[4], 'EX', ARGV[5])
      ended = ended + 1
    end
    redis.call('ZREM', KEYS[1], member)
  end
end
return ended
`;
