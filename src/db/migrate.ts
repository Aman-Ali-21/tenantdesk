import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

// Any fixed number works, as long as every migration run uses the same one.
const MIGRATION_LOCK_ID = 7_201_001;

export async function runMigrations(
  ownerUrl: string,
  migrationsFolder = path.join(process.cwd(), "src/db/migrations"),
): Promise<void> {
  const client = new Client({ connectionString: ownerUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    // Drizzle does not lock, so two deployments could otherwise apply the same migration.
    // Closing the connection releases the lock.
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end();
  }
}
