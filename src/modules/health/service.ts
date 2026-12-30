import type { Logger } from "@/lib/logger";

const CHECK_TIMEOUT_MS = 2_000;

type CheckResult = "ok" | "failed";
export type Readiness = { ready: boolean; checks: Record<string, CheckResult> };

/** Results name only the dependency and its state. The reason for a failure goes to the log. */
export async function checkReadiness(
  checks: Record<string, () => Promise<unknown>>,
  options: { logger: Logger; timeoutMs?: number },
): Promise<Readiness> {
  const { logger, timeoutMs = CHECK_TIMEOUT_MS } = options;
  const results = await Promise.all(
    Object.entries(checks).map(async ([name, check]): Promise<[string, CheckResult]> => {
      try {
        await withTimeout(check(), timeoutMs);
        return [name, "ok"];
      } catch (err) {
        logger.warn("readiness check failed", { dependency: name, err });
        return [name, "failed"];
      }
    }),
  );
  return {
    ready: results.every(([, result]) => result === "ok"),
    checks: Object.fromEntries(results),
  };
}

async function withTimeout(work: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
