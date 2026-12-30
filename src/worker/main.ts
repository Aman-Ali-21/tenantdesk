import { EnvValidationError, getEnv, type Env } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { startSystemWorker } from "./system-worker";

// Hosts usually force-stop a container after 30 seconds. Stop first, so the reason is logged.
const SHUTDOWN_TIMEOUT_MS = 25_000;

function loadEnv(): Env {
  try {
    return getEnv();
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL }).child({ process: "worker" });
const worker = startSystemWorker({ redisUrl: env.REDIS_URL, logger });

let stopping = false;

async function shutDown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info("worker stopping", { signal });
  setTimeout(() => {
    logger.error("worker did not stop in time");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  try {
    await worker.stop();
    logger.info("worker stopped");
  } catch (err) {
    logger.error("worker failed to stop cleanly", { err });
    process.exitCode = 1;
  }
}

process.on("SIGTERM", shutDown);
process.on("SIGINT", shutDown);

await worker.ready();
logger.info("worker ready");
