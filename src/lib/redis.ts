import { Redis } from "ioredis";
import { getEnv } from "./env";
import { getLogger } from "./logger";

const CONNECT_TIMEOUT_MS = 5_000;
const COMMAND_TIMEOUT_MS = 5_000;

type Options = { onError: (error: Error) => void };

/** For web requests: fails quickly, so a Redis outage never leaves a request hanging. */
export function connectForCommands(url: string, { onError }: Options): Redis {
  const redis = new Redis(url, {
    connectTimeout: CONNECT_TIMEOUT_MS,
    commandTimeout: COMMAND_TIMEOUT_MS,
    maxRetriesPerRequest: 1,
  });
  // Without a listener, ioredis prints connection errors itself.
  return redis.on("error", onError);
}

/** For BullMQ workers, whose blocking commands must wait through an outage. */
export function connectForWorker(url: string, { onError }: Options): Redis {
  const redis = new Redis(url, {
    connectTimeout: CONNECT_TIMEOUT_MS,
    maxRetriesPerRequest: null,
  });
  return redis.on("error", onError);
}

// Stored globally because Next.js reloads modules during development, which would leak connections.
const globalStore = globalThis as typeof globalThis & { tenantdeskRedis?: Redis };

export function getRedis(): Redis {
  globalStore.tenantdeskRedis ??= connectForCommands(getEnv().REDIS_URL, {
    onError: (err) => getLogger().warn("redis connection error", { err }),
  });
  return globalStore.tenantdeskRedis;
}
