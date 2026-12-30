import { parseSetupEnv } from "@/lib/env";
import { setupRoles } from "../setup-roles";
import { run } from "./run";

await run("database setup", async () => {
  const env = parseSetupEnv(process.env);
  await setupRoles({
    admin: env.ADMIN_DATABASE_URL,
    owner: env.MIGRATION_DATABASE_URL,
    app: env.DATABASE_URL,
  });
});
