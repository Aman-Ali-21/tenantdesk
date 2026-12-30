import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedRedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getDatabase } from "@/db/client";
import { getRedis } from "@/lib/redis";
import { startPostgres } from "./postgres";
import { startRedis } from "./redis";

let postgres: StartedPostgreSqlContainer;
let redis: StartedRedisContainer;

beforeAll(async () => {
  [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
  vi.stubEnv("APP_ENV", "local");
  vi.stubEnv("DATABASE_URL", postgres.getConnectionUri());
  vi.stubEnv("REDIS_URL", redis.getConnectionUrl());
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-that-is-long-enough-to-use");
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("CLIENT_IP_HEADER", "x-forwarded-for");
});

afterAll(async () => {
  if (redis) getRedis().disconnect();
  if (postgres) await getDatabase().close();
  await Promise.all([postgres?.stop(), redis?.stop()]);
  vi.unstubAllEnvs();
});

it("reports liveness and readiness as dependencies stop", async () => {
  const live = await import("@/app/api/health/route");
  const ready = await import("@/app/api/health/ready/route");

  expect(live.GET().status).toBe(200);
  const healthy = await ready.GET();
  expect(healthy.status).toBe(200);
  expect(await healthy.json()).toEqual({ status: "ok", checks: { postgres: "ok", redis: "ok" } });

  await redis.stop();
  const withoutRedis = await ready.GET();
  expect(withoutRedis.status).toBe(503);
  expect(await withoutRedis.json()).toEqual({
    status: "unavailable",
    checks: { postgres: "ok", redis: "failed" },
  });

  await postgres.stop();
  const withoutBoth = await ready.GET();
  expect(withoutBoth.status).toBe(503);
  expect(await withoutBoth.json()).toMatchObject({ checks: { postgres: "failed", redis: "failed" } });
  expect(live.GET().status).toBe(200);
}, 90_000);
