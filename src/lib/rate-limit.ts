import type { Redis } from "ioredis";

export type RateLimitRule = { max: number; windowSeconds: number };
export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };
export type RateLimiter = (key: string, rule: RateLimitRule) => Promise<RateLimitResult>;

// One script, so a crash between the two steps cannot leave a counter that never expires.
const COUNT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return { count, redis.call("TTL", KEYS[1]) }
`;

/**
 * Counts in Redis, so limits hold across restarts and several web processes. The window starts at
 * the first attempt. If Redis is down this throws, which refuses the request.
 */
export function createRateLimiter(redis: Redis): RateLimiter {
  return async (key, rule) => {
    const [count, ttl] = (await redis.eval(
      COUNT_SCRIPT,
      1,
      `rate-limit:${key}`,
      rule.windowSeconds,
    )) as [number, number];
    return { allowed: count <= rule.max, retryAfterSeconds: Math.max(ttl, 1) };
  };
}
