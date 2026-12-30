import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv, parseWorkerEnv } from "./env";

const valid = {
  APP_ENV: "production",
  DATABASE_URL: "postgres://app:s3cret-db@db.internal:5432/tenantdesk",
  REDIS_URL: "rediss://default:s3cret-redis@redis.internal:6379",
};

function failureFor(source: Record<string, string | undefined>): string {
  try {
    parseEnv(source);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvValidationError);
    return String(error);
  }
  throw new Error("Expected parseEnv to fail");
}

describe("parseEnv", () => {
  it("returns typed values and applies defaults", () => {
    expect(parseEnv(valid)).toEqual({ ...valid, LOG_LEVEL: "info" });
  });

  it.each(["APP_ENV", "DATABASE_URL", "REDIS_URL"])("names %s when it is missing", (name) => {
    expect(failureFor({ ...valid, [name]: undefined })).toContain(name);
  });

  it("reports every problem at once", () => {
    const message = failureFor({});
    expect(message).toContain("APP_ENV");
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("REDIS_URL");
  });

  it.each([
    ["APP_ENV", "hunter2-env"],
    ["LOG_LEVEL", "hunter2-level"],
    ["DATABASE_URL", "mysql://root:hunter2@db/app"],
    ["DATABASE_URL", "hunter2 is not a url"],
    ["REDIS_URL", "http://:hunter2@redis"],
  ])("names %s without printing its invalid value", (name, value) => {
    const message = failureFor({ ...valid, [name]: value });
    expect(message).toContain(name);
    expect(message).not.toContain("hunter2");
  });

  it.each(["DATABASE_URL", "REDIS_URL"])("rejects the local password in %s when deployed", (name) => {
    const local = {
      DATABASE_URL: "postgres://tenantdesk_app:tenantdesk_local@db:5432/tenantdesk",
      REDIS_URL: "redis://:tenantdesk_local@redis:6379",
    }[name];
    const message = failureFor({ ...valid, [name]: local });
    expect(message).toContain(name);
    expect(message).not.toContain("tenantdesk_local");
    expect(() => parseEnv({ ...valid, APP_ENV: "local", [name]: local })).not.toThrow();
  });
});

describe("parseWorkerEnv", () => {
  const worker = {
    ...valid,
    SMTP_URL: "smtps://user:pass@mail.example.com",
    EMAIL_FROM: "TenantDesk <no-reply@example.com>",
  };

  it("adds the email settings", () => {
    expect(parseWorkerEnv(worker)).toEqual({ ...worker, LOG_LEVEL: "info" });
    expect(() => parseWorkerEnv({ ...worker, EMAIL_FROM: "no-reply@example.com" })).not.toThrow();
  });

  it.each([
    ["SMTP_URL", undefined],
    ["SMTP_URL", "https://mail.example.com"],
    ["EMAIL_FROM", undefined],
    ["EMAIL_FROM", "TenantDesk"],
    ["EMAIL_FROM", "A <a@example.com>, B <b@example.com>"],
    ["EMAIL_FROM", "a@example.com\r\nBcc: b@example.com"],
  ])("rejects %s when it is %j", (name, value) => {
    expect(() => parseWorkerEnv({ ...worker, [name]: value })).toThrow(name);
  });

  it("keeps mail server credentials out of the web process", () => {
    expect(parseEnv(worker)).not.toHaveProperty("SMTP_URL");
  });
});
