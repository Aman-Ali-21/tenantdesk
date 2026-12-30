import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { getLogger } from "@/lib/logger";
import { getRedis } from "@/lib/redis";
import { emailJobSchema, type EmailJob } from "./messages";

export const EMAIL_QUEUE = "email";

const EMAIL_ATTEMPTS = 6;
const EMAIL_RETRY_DELAY_MS = 10_000;

/** Emails contain secret links, so a job is deleted as soon as it is sent or finally fails. */
export function createEmailQueue(
  connection: Redis,
  options: { onError: (error: Error) => void; retryDelayMs?: number },
) {
  const queue = new Queue<EmailJob, void, EmailJob["template"]>(EMAIL_QUEUE, {
    connection,
    defaultJobOptions: {
      // Doubling delays: about five minutes in total, well within the life of a link.
      attempts: EMAIL_ATTEMPTS,
      backoff: { type: "exponential", delay: options.retryDelayMs ?? EMAIL_RETRY_DELAY_MS },
      removeOnComplete: true,
      removeOnFail: true,
    },
    skipWaitingForReady: true,
  });
  queue.on("error", options.onError);
  return {
    queue,
    enqueueEmail: async (job: EmailJob) => queue.add(job.template, emailJobSchema.parse(job)),
    close: () => queue.close(),
  };
}

// Stored globally because Next.js reloads modules during development.
const globalStore = globalThis as typeof globalThis & {
  tenantdeskEmailQueue?: ReturnType<typeof createEmailQueue>;
};

export function getEmailQueue() {
  globalStore.tenantdeskEmailQueue ??= createEmailQueue(getRedis(), {
    onError: (err) => getLogger().warn("email queue error", { err }),
  });
  return globalStore.tenantdeskEmailQueue;
}
