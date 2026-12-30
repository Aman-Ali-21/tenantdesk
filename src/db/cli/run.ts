import { EnvValidationError } from "@/lib/env";
import { createLogger } from "@/lib/logger";

/** Runs a database script with safe logging and a failing exit code on error. */
export async function run(name: string, task: () => Promise<void>): Promise<void> {
  const logger = createLogger({ level: "info" });
  try {
    await task();
    logger.info(`${name} finished`);
  } catch (err) {
    if (err instanceof EnvValidationError) console.error(err.message);
    else logger.error(`${name} failed`, { err });
    process.exitCode = 1;
  }
}
