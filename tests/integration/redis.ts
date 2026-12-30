import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";

export function startRedis(): Promise<StartedRedisContainer> {
  return new RedisContainer("redis:8.12.2-alpine").withPassword("test-password").start();
}
