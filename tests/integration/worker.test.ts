import { spawn } from "node:child_process";
import type { StartedRedisContainer } from "@testcontainers/redis";
import { QueueEvents } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "@/lib/logger";
import { createSystemQueue, SYSTEM_QUEUE } from "@/lib/queue";
import { connectForCommands, connectForWorker } from "@/lib/redis";
import { startSystemWorker, type SystemProcessors } from "@/worker/system-worker";
import { startRedis } from "./redis";

const JOB_TIMEOUT_MS = 20_000;
const lines: string[] = [];
const logger = createLogger({ level: "debug", destination: { write: (line) => lines.push(line) } });
const onError = () => {};

let container: StartedRedisContainer;
let commands: ReturnType<typeof connectForCommands>;
let eventConnection: ReturnType<typeof connectForWorker>;
let system: ReturnType<typeof createSystemQueue>;
let events: QueueEvents;

beforeAll(async () => {
  container = await startRedis();
  commands = connectForCommands(container.getConnectionUrl(), { onError });
  eventConnection = connectForWorker(container.getConnectionUrl(), { onError });
  system = createSystemQueue(commands, { onError });
  events = new QueueEvents(SYSTEM_QUEUE, { connection: eventConnection });
  await events.waitUntilReady();
});

afterAll(async () => {
  await events?.close();
  await system?.close();
  eventConnection?.disconnect();
  commands?.disconnect();
  await container?.stop();
});

function start(processors?: SystemProcessors) {
  return startSystemWorker({ redisUrl: container.getConnectionUrl(), logger, processors });
}

describe("system worker", () => {
  it("processes a job in a separate process", async () => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/worker/main.ts"], {
      env: {
        ...process.env,
        APP_ENV: "local",
        DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
        REDIS_URL: container.getConnectionUrl(),
        SMTP_URL: "smtp://127.0.0.1:1",
        EMAIL_FROM: "no-reply@example.com",
      },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    try {
      const job = await system.enqueuePing({ requestId: "req-process" });
      const result = await job.waitUntilFinished(events, JOB_TIMEOUT_MS);
      expect(result, output).toMatchObject({ pid: child.pid });
      expect(result.pid).not.toBe(process.pid);
    } finally {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
  });

  it("retries a job after a failure", async () => {
    let attempts = 0;
    const worker = start({
      ping: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("temporary failure");
        return { pid: process.pid };
      },
    });
    try {
      const job = await system.enqueuePing({ requestId: "req-retry" });
      await job.waitUntilFinished(events, JOB_TIMEOUT_MS);
      expect(attempts).toBe(2);
      expect(lines.join("")).toContain("temporary failure");
    } finally {
      await worker.stop();
    }
  });

  it("fails an invalid payload at once, without retrying or logging it", async () => {
    let attempts = 0;
    const worker = start({
      ping: async () => {
        attempts += 1;
        return { pid: process.pid };
      },
    });
    try {
      const job = await system.queue.add("ping", { requestId: 42, note: "hunter2" } as never);
      await expect(job.waitUntilFinished(events, JOB_TIMEOUT_MS)).rejects.toThrow(/invalid payload/);
      expect(attempts).toBe(0);
      expect((await system.queue.getJob(job.id ?? ""))?.attemptsMade).toBe(1);
      expect(lines.join("")).not.toContain("hunter2");
    } finally {
      await worker.stop();
    }
  });

  it("finishes the current job before stopping", async () => {
    let started = () => {};
    const running = new Promise<void>((resolve) => (started = resolve));
    let finished = false;
    const worker = start({
      ping: async () => {
        started();
        await new Promise((resolve) => setTimeout(resolve, 500));
        finished = true;
        return { pid: process.pid };
      },
    });
    const job = await system.enqueuePing({ requestId: "req-stop" });
    await running;
    await worker.stop();
    expect(finished).toBe(true);
    expect(await job.getState()).toBe("completed");
  });
});

it("fails quickly instead of hanging when Redis is unreachable", async () => {
  const unreachable = connectForCommands("redis://127.0.0.1:1", { onError });
  const queue = createSystemQueue(unreachable, { onError });
  try {
    await expect(queue.enqueuePing({ requestId: "req-down" })).rejects.toThrow();
  } finally {
    unreachable.disconnect();
    await queue.close();
  }
}, 15_000);
