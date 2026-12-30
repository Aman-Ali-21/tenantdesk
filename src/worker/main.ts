import { EnvValidationError, parseWorkerEnv, type WorkerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createSmtpSender } from "@/modules/email/sender";
import { startEmailWorker } from "./email-worker";
import { startSystemWorker } from "./system-worker";

// Hosts usually force-stop a container after 30 seconds. Stop first, so the reason is logged.
const SHUTDOWN_TIMEOUT_MS = 25_000;

function loadEnv(): WorkerEnv {
  try {
    return parseWorkerEnv(process.env);
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL }).child({ process: "worker" });
const sender = createSmtpSender({
  url: env.SMTP_URL,
  from: env.EMAIL_FROM,
  // Emails contain secret links. Only the local test inbox has no encryption.
  requireTls: env.APP_ENV !== "local",
});
const shared = { redisUrl: env.REDIS_URL, logger };
const workers = [startSystemWorker(shared), startEmailWorker({ ...shared, sender })];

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
    await Promise.all(workers.map((worker) => worker.stop()));
    sender.close();
    logger.info("worker stopped");
  } catch (err) {
    logger.error("worker failed to stop cleanly", { err });
    process.exitCode = 1;
  }
}

process.on("SIGTERM", shutDown);
process.on("SIGINT", shutDown);

await Promise.all(workers.map((worker) => worker.ready()));
logger.info("worker ready");
