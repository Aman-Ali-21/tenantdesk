import { parseMigrationEnv } from "@/lib/env";
import { runMigrations } from "../migrate";
import { run } from "./run";

await run("database migration", async () => {
  await runMigrations(parseMigrationEnv(process.env).MIGRATION_DATABASE_URL);
});
