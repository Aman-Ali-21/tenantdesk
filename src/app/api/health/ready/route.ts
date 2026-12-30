import { sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { getLogger } from "@/lib/logger";
import { getRedis } from "@/lib/redis";
import { checkReadiness } from "@/modules/health/service";

export const dynamic = "force-dynamic";

/** Readiness: the process can do useful work, because Postgres and Redis both respond. */
export async function GET(): Promise<Response> {
  const { ready, checks } = await checkReadiness(
    {
      postgres: async () => getDatabase().db.execute(sql`select 1`),
      redis: async () => getRedis().ping(),
    },
    { logger: getLogger() },
  );
  return Response.json(
    { status: ready ? "ok" : "unavailable", checks },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
