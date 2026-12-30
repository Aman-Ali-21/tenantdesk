import { UnrecoverableError, Worker } from "bullmq";
import type { Logger } from "@/lib/logger";
import { pingPayloadSchema, SYSTEM_QUEUE, type PingPayload, type PingResult } from "@/lib/queue";
import { connectForWorker } from "@/lib/redis";

export type SystemProcessors = { ping: (payload: PingPayload) => Promise<PingResult> };

const defaultProcessors: SystemProcessors = {
  ping: async () => ({ pid: process.pid }),
};

export function startSystemWorker(options: {
  redisUrl: string;
  logger: Logger;
  processors?: SystemProcessors;
}) {
  const { redisUrl, processors = defaultProcessors } = options;
  const logger = options.logger.child({ queue: SYSTEM_QUEUE });
  const onError = (err: Error) => logger.warn("worker connection error", { err });
  const connection = connectForWorker(redisUrl, { onError });

  const worker = new Worker<unknown, PingResult>(
    SYSTEM_QUEUE,
    async (job) => {
      // Trying again cannot fix either of these, so skip the retries.
      if (job.name !== "ping") throw new UnrecoverableError(`unknown job: ${job.name}`);
      const payload = pingPayloadSchema.safeParse(job.data);
      if (!payload.success) throw new UnrecoverableError(`invalid payload for job: ${job.name}`);
      return processors.ping(payload.data);
    },
    { connection },
  );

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
