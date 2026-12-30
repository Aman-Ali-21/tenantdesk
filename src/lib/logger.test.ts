import { describe, expect, it } from "vitest";
import { createLogger } from "./logger";

function capture() {
  const lines: string[] = [];
  const logger = createLogger({ level: "debug", destination: { write: (line) => lines.push(line) } });
  return { logger, output: () => lines.join("") };
}

describe("logger", () => {
  it("writes structured JSON", () => {
    const { logger, output } = capture();
    logger.info("job finished", { jobId: "42", tokensIn: 10, tokens_out: 5 });
    expect(JSON.parse(output())).toMatchObject({
      level: "info",
      msg: "job finished",
      jobId: "42",
      tokensIn: 10,
      tokens_out: 5,
    });
  });

  it("redacts sensitive fields at any depth", () => {
    const { logger, output } = capture();
    logger.info("request", {
      password: "hunter2",
      user: { resetToken: "hunter2", profile: { list: [{ api_key: "hunter2" }] } },
      headers: { Authorization: "Bearer hunter2", "set-cookie": ["sid=hunter2"] },
      content: "hunter2 is what the customer wrote",
    });
    expect(output()).not.toContain("hunter2");
    expect(output()).toContain("[redacted]");
  });

  it("redacts fields bound to child and grandchild loggers", () => {
    const { logger, output } = capture();
    logger.child({ token: "hunter2" }).child({ secret: "hunter2", orgId: "o1" }).info("hello");
    expect(output()).not.toContain("hunter2");
    expect(output()).toContain("o1");
  });

  it("masks credentials inside URLs in messages, fields and URL objects", () => {
    const { logger, output } = capture();
    logger.warn("cannot reach postgres://app:hunter2@db:5432/x", {
      target: "redis://:hunter2@redis:6379",
      url: new URL("https://u:hunter2@example.com/"),
    });
    expect(output()).not.toContain("hunter2");
    expect(output()).toContain("@db:5432/x");
  });

  it("logs an error's type, code, stack and cause but not its query parameters", () => {
    const { logger, output } = capture();
    const cause = Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
    const error = new Error("Failed query: insert into messages\nparams: hunter2", { cause });
    logger.error("save failed", { err: error });
    const entry = JSON.parse(output());
    expect(output()).not.toContain("hunter2");
    expect(entry.err).toMatchObject({
      type: "Error",
      message: "Failed query: insert into messages",
      cause: { code: "ECONNREFUSED" },
    });
    expect(entry.err.stack).toContain("logger.test.ts");
  });

  it("survives circular values", () => {
    const { logger, output } = capture();
    const loop: Record<string, unknown> = { name: "loop" };
    loop.self = loop;
    logger.info("circular", { loop });
    expect(output()).toContain("circular");
  });
});
