export const dynamic = "force-dynamic";

/** Liveness: the process can answer. It ignores dependencies, so an outage causes no restarts. */
export function GET(): Response {
  return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
