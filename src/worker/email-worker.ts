import { UnrecoverableError } from "bullmq";
import type { Logger } from "@/lib/logger";
import { emailJobSchema, renderEmail } from "@/modules/email/messages";
import { EMAIL_QUEUE } from "@/modules/email/queue";
import { EmailSendError, type EmailSender } from "@/modules/email/sender";
import { startWorker } from "./start-worker";

export function startEmailWorker(options: { redisUrl: string; logger: Logger; sender: EmailSender }) {
  const { redisUrl, logger, sender } = options;
  return startWorker<void>({
    queue: EMAIL_QUEUE,
    redisUrl,
    logger,
    process: async (job) => {
      const payload = emailJobSchema.safeParse(job.data);
      if (!payload.success) throw new UnrecoverableError(`invalid payload for job: ${job.name}`);
      try {
        await sender.send(renderEmail(payload.data));
      } catch (error) {
        if (error instanceof EmailSendError && error.permanent) throw new UnrecoverableError(error.message);
        throw error;
      }
    },
  });
}
