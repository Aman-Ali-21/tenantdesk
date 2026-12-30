import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { z } from "zod";

export const SYSTEM_QUEUE = "system";

/** Proves that jobs reach the worker. Product queues arrive with the features that need them. */
export const pingPayloadSchema = z.object({ requestId: z.string().min(1) });
export type PingPayload = z.infer<typeof pingPayloadSchema>;
export type PingResult = { pid: number };

const DAY_IN_SECONDS = 24 * 60 * 60;

const defaultJobOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 1_000 },
  removeOnComplete: { age: DAY_IN_SECONDS, count: 1_000 },
  // Kept longer, so that failures can be investigated.
  removeOnFail: { age: 7 * DAY_IN_SECONDS },
};

/** The caller owns the connection: BullMQ cannot create one itself inside a bundle. */
export function createSystemQueue(connection: Redis, options: { onError: (error: Error) => void }) {
  const queue = new Queue<PingPayload, PingResult, "ping">(SYSTEM_QUEUE, {
    connection,
    defaultJobOptions,
    // By default BullMQ waits for Redis indefinitely, which would hang a web request.
    skipWaitingForReady: true,
  });
  queue.on("error", options.onError);
  return {
    queue,
    enqueuePing: (payload: PingPayload) => queue.add("ping", pingPayloadSchema.parse(payload)),
    close: () => queue.close(),
  };
}
