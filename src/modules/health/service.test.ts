import { describe, expect, it } from "vitest";
import { createLogger } from "@/lib/logger";
import { checkReadiness } from "./service";

function setup() {
  const lines: string[] = [];
  const logger = createLogger({ level: "debug", destination: { write: (line) => lines.push(line) } });
  return { logger, output: () => lines.join("") };
}

describe("checkReadiness", () => {
  it("is ready when every dependency responds", async () => {
    const { logger, output } = setup();
    const checks = { postgres: async () => 1, redis: async () => "PONG" };
    expect(await checkReadiness(checks, { logger })).toEqual({
      ready: true,
      checks: { postgres: "ok", redis: "ok" },
    });
    expect(output()).toBe("");
  });

  it("reports which dependency failed, and logs why without returning it", async () => {
    const { logger, output } = setup();
    const checks = {
      postgres: async () => 1,
      redis: () => Promise.reject(new Error("refused by 10.0.0.7")),
    };
    const result = await checkReadiness(checks, { logger });
    expect(result).toEqual({ ready: false, checks: { postgres: "ok", redis: "failed" } });
    expect(output()).toContain("10.0.0.7");
  });

  it("does not wait for a dependency that hangs", async () => {
    const { logger, output } = setup();
    const checks = { postgres: () => new Promise(() => {}) };
    const result = await checkReadiness(checks, { logger, timeoutMs: 20 });
    expect(result).toEqual({ ready: false, checks: { postgres: "failed" } });
    expect(output()).toContain("timed out");
  });
});
