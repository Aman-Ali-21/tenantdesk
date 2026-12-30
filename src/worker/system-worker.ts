import { UnrecoverableError } from "bullmq";
import type { Logger } from "@/lib/logger";
import { pingPayloadSchema, SYSTEM_QUEUE, type PingPayload, type PingResult } from "@/lib/queue";
import { startWorker } from "./start-worker";

export type SystemProcessors = { ping: (payload: PingPayload) => Promise<PingResult> };

const defaultProcessors: SystemProcessors = {
  ping: async () => ({ pid: process.pid }),
};

export function startSystemWorker(options: {
  redisUrl: string;
  logger: Logger;
  processors?: SystemProcessors;
}) {
  const { redisUrl, logger, processors = defaultProcessors } = options;
  return startWorker<PingResult>({
    queue: SYSTEM_QUEUE,
    redisUrl,
    logger,
    process: async (job) => {
      // Trying again cannot fix either of these, so skip the retries.
      if (job.name !== "ping") throw new UnrecoverableError(`unknown job: ${job.name}`);
      const payload = pingPayloadSchema.safeParse(job.data);
      if (!payload.success) throw new UnrecoverableError(`invalid payload for job: ${job.name}`);
      return processors.ping(payload.data);
    },
  });
}
