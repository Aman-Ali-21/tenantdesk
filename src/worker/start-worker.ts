import { Worker, type Job } from "bullmq";
import type { Logger } from "@/lib/logger";
import { connectForWorker } from "@/lib/redis";

export type RunningWorker = { ready: () => Promise<unknown>; stop: () => Promise<void> };

/** The connection, logging and shutdown that every queue's worker shares. Never logs job data. */
export function startWorker<Result>(options: {
  queue: string;
  redisUrl: string;
  logger: Logger;
  process: (job: Job<unknown, Result>) => Promise<Result>;
}): RunningWorker {
  const logger = options.logger.child({ queue: options.queue });
  const onError = (err: Error) => logger.warn("worker connection error", { err });
  const connection = connectForWorker(options.redisUrl, { onError });
  const worker = new Worker<unknown, Result>(options.queue, options.process, { connection });

  worker.on("error", onError);
  worker.on("completed", (job) => logger.info("job completed", { jobId: job.id, job: job.name }));
  worker.on("failed", (job, err) =>
    logger.error("job failed", { jobId: job?.id, job: job?.name, attempt: job?.attemptsMade, err }),
  );

  return {
    ready: () => worker.waitUntilReady(),
    /** Takes no new jobs and waits for the current ones. */
    stop: async () => {
      await worker.close();
      connection.disconnect();
    },
  };
}
