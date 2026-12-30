import type { StartedRedisContainer } from "@testcontainers/redis";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { connectForCommands } from "@/lib/redis";
import { createEmailQueue, EMAIL_QUEUE } from "@/modules/email/queue";
import { createSmtpSender, EmailSendError, type EmailSender } from "@/modules/email/sender";
import { startEmailWorker } from "@/worker/email-worker";
import { createMemoryEmailSender } from "../support/memory-email-sender";
import { startRedis } from "./redis";

const WAIT = { timeout: 20_000, interval: 50 };
const SECRET = "secret-token-hunter2";
const RECIPIENT = "person@example.com";
const job = {
  template: "reset-password",
  to: RECIPIENT,
  url: `https://app.example.com/reset?token=${SECRET}`,
} as const;

const lines: string[] = [];
const logger = createLogger({ level: "debug", destination: { write: (line) => lines.push(line) } });
const onError = () => {};

let redisContainer: StartedRedisContainer;
let mailpit: StartedTestContainer;
let redis: ReturnType<typeof connectForCommands>;
let emails: ReturnType<typeof createEmailQueue>;

beforeAll(async () => {
  [redisContainer, mailpit] = await Promise.all([
    startRedis(),
    new GenericContainer("axllent/mailpit:v1.35.1")
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp("/readyz", 8025))
      .start(),
  ]);
  redis = connectForCommands(redisContainer.getConnectionUrl(), { onError });
  emails = createEmailQueue(redis, { onError, retryDelayMs: 10 });
});

afterAll(async () => {
  await emails?.close();
  redis?.disconnect();
  await Promise.all([redisContainer?.stop(), mailpit?.stop()]);
});

beforeEach(() => {
  lines.length = 0;
});

const smtpUrl = () => `smtp://${mailpit.getHost()}:${mailpit.getMappedPort(1025)}`;
const inboxUrl = () => `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}/api/v1`;

async function withWorker(sender: EmailSender, work: () => Promise<void>): Promise<void> {
  const worker = startEmailWorker({ redisUrl: redisContainer.getConnectionUrl(), logger, sender });
  try {
    await worker.ready();
    await work();
  } finally {
    await worker.stop();
  }
}

/** Everything Redis holds, whatever its type. */
async function dumpRedis(): Promise<string> {
  const parts: string[] = [];
  for (const key of await redis.keys("*")) {
    const type = await redis.type(key);
    const value =
      type === "hash"
        ? await redis.hgetall(key)
        : type === "stream"
          ? await redis.xrange(key, "-", "+")
          : type === "zset"
            ? await redis.zrange(key, 0, -1)
            : type === "list"
              ? await redis.lrange(key, 0, -1)
              : type === "set"
                ? await redis.smembers(key)
                : await redis.get(key);
    parts.push(key, JSON.stringify(value));
  }
  return parts.join("\n");
}

function expectNothingLeaked(text: string) {
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(RECIPIENT);
}

describe("email worker", () => {
  it("sends the email and leaves no trace of the link", async () => {
    const sender = createMemoryEmailSender();
    await emails.enqueueEmail(job);
    // Proves that the check below can see a waiting job.
    expect(await dumpRedis()).toContain(SECRET);
    await withWorker(sender, async () => {
      await vi.waitFor(() => expect(lines.join("")).toContain("job completed"), WAIT);
    });
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]).toMatchObject({ to: RECIPIENT, text: expect.stringContaining(job.url) });
    expectNothingLeaked(await dumpRedis());
    expectNothingLeaked(lines.join(""));
  });

  it("retries a temporary failure", async () => {
    let attempts = 0;
    const send = async () => {
      attempts += 1;
      if (attempts < 3) throw new EmailSendError({ code: "ECONNECTION" });
    };
    await withWorker({ send, close: () => {} }, async () => {
      await emails.enqueueEmail(job);
      await vi.waitFor(() => expect(lines.join("")).toContain("job completed"), WAIT);
    });
    expect(attempts).toBe(3);
  });

  it("removes the job after the last failed attempt", async () => {
    let attempts = 0;
    const send = async () => {
      attempts += 1;
      throw new EmailSendError({ code: "ECONNECTION" });
    };
    await withWorker({ send, close: () => {} }, async () => {
      const queued = await emails.enqueueEmail(job);
      const allowed = queued.opts.attempts ?? 0;
      expect(allowed).toBeGreaterThan(1);
      await vi.waitFor(async () => {
        expect(attempts).toBe(allowed);
        expect(await emails.queue.getJob(queued.id ?? "")).toBeUndefined();
      }, WAIT);
    });
    expectNothingLeaked(await dumpRedis());
    expectNothingLeaked(lines.join(""));
  });

  it("does not retry an address that the mail server refuses for good", async () => {
    let attempts = 0;
    const send = async () => {
      attempts += 1;
      throw new EmailSendError({ code: "EENVELOPE", responseCode: 550 });
    };
    await withWorker({ send, close: () => {} }, async () => {
      const queued = await emails.enqueueEmail(job);
      await vi.waitFor(
        async () => expect(await emails.queue.getJob(queued.id ?? "")).toBeUndefined(),
        WAIT,
      );
    });
    expect(attempts).toBe(1);
  });

  it("rejects an invalid email before it is queued", async () => {
    await expect(emails.enqueueEmail({ ...job, to: "not an address" })).rejects.toThrow();
    expect(await redis.exists(`bull:${EMAIL_QUEUE}:wait`)).toBe(0);
  });
});

describe("SMTP sender", () => {
  const email = { to: RECIPIENT, subject: "Grüße", text: `Open this link:\n${job.url}\n` };
  const from = "TenantDesk <no-reply@example.com>";

  it("delivers to a real mail server", async () => {
    const sender = createSmtpSender({ url: smtpUrl(), from, requireTls: false });
    await sender.send(email);
    sender.close();
    const { messages } = (await (await fetch(`${inboxUrl()}/messages`)).json()) as {
      messages: { ID: string }[];
    };
    expect(messages).toHaveLength(1);
    const message = await (await fetch(`${inboxUrl()}/message/${messages[0]?.ID}`)).json();
    expect(message).toMatchObject({
      From: { Name: "TenantDesk", Address: "no-reply@example.com" },
      To: [{ Address: RECIPIENT }],
      Subject: "Grüße",
      Text: expect.stringContaining(job.url),
    });
  });

  it("refuses to send without encryption when it is required", async () => {
    const sender = createSmtpSender({ url: smtpUrl(), from, requireTls: true });
    await expect(sender.send(email)).rejects.toBeInstanceOf(EmailSendError);
    sender.close();
  });

  it("reports a failure without the address, link or password", async () => {
    const url = "smtp://user:hunter2-password@127.0.0.1:1";
    const sender = createSmtpSender({ url, from, requireTls: false });
    const error = await sender.send(email).catch((reason: unknown) => reason);
    sender.close();
    expect(error).toBeInstanceOf(EmailSendError);
    expect(error).toMatchObject({ permanent: false });
    const shown = `${String(error)} ${JSON.stringify(error)} ${String((error as Error).cause)}`;
    expectNothingLeaked(shown);
    expect(shown).not.toContain("hunter2");
  });
});
