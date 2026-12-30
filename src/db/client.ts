import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import * as schema from "./schema";

const MAX_CONNECTIONS = 10;
const CONNECT_TIMEOUT_MS = 5_000;
const QUERY_TIMEOUT_MS = 10_000;

export function createDatabase(
  url: string,
  options: { onIdleError: (error: Error) => void; maxConnections?: number },
) {
  const pool = new Pool({
    connectionString: url,
    max: options.maxConnections ?? MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: QUERY_TIMEOUT_MS,
  });
  // Without a listener, losing an idle connection would crash the process. The pool replaces it.
  pool.on("error", options.onIdleError);
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

export type Database = ReturnType<typeof createDatabase>;

// Stored globally because Next.js reloads modules during development, which would leak pools.
const globalStore = globalThis as typeof globalThis & { tenantdeskDatabase?: Database };

export function getDatabase(): Database {
  globalStore.tenantdeskDatabase ??= createDatabase(getEnv().DATABASE_URL, {
    onIdleError: (err) => getLogger().warn("idle database connection lost", { err }),
  });
  return globalStore.tenantdeskDatabase;
}
