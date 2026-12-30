import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv, parseWorkerEnv } from "./env";

const valid = {
  APP_ENV: "production",
  DATABASE_URL: "postgres://app:s3cret-db@db.internal:5432/tenantdesk",
  REDIS_URL: "rediss://default:s3cret-redis@redis.internal:6379",
  BETTER_AUTH_SECRET: "s3cret-auth-value-of-32-characters",
  APP_URL: "https://app.example.com",
  CLIENT_IP_HEADER: "x-real-ip",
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

  it.each([
    "APP_ENV",
    "DATABASE_URL",
    "REDIS_URL",
    "BETTER_AUTH_SECRET",
    "APP_URL",
    "CLIENT_IP_HEADER",
  ])("names %s when it is missing", (name) => {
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
    ["BETTER_AUTH_SECRET", "hunter2-too-short"],
    ["APP_URL", "ftp://hunter2.example.com"],
    ["APP_URL", "https://example.com/hunter2"],
    ["APP_URL", "http://hunter2.example.com"],
    ["CLIENT_IP_HEADER", "hunter2: header"],
  ])("names %s without printing its invalid value", (name, value) => {
    const message = failureFor({ ...valid, [name]: value });
    expect(message).toContain(name);
    expect(message).not.toContain("hunter2");
  });

  it.each(["DATABASE_URL", "REDIS_URL", "BETTER_AUTH_SECRET"])("rejects the local password in %s when deployed", (name) => {
    const local = {
      DATABASE_URL: "postgres://tenantdesk_app:tenantdesk_local@db:5432/tenantdesk",
      REDIS_URL: "redis://:tenantdesk_local@redis:6379",
      BETTER_AUTH_SECRET: "tenantdesk_local_secret_for_development",
    }[name];
    const message = failureFor({ ...valid, [name]: local });
    expect(message).toContain(name);
    expect(message).not.toContain("tenantdesk_local");
    expect(() => parseEnv({ ...valid, APP_ENV: "local", [name]: local })).not.toThrow();
  });
});

it("allows plain http only for local development", () => {
  const local = { ...valid, APP_ENV: "local", APP_URL: "http://localhost:3000/" };
  expect(parseEnv(local).APP_URL).toBe("http://localhost:3000");
});

describe("parseWorkerEnv", () => {
  const worker = {
    APP_ENV: valid.APP_ENV,
    DATABASE_URL: valid.DATABASE_URL,
    REDIS_URL: valid.REDIS_URL,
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

  it("keeps each process to its own secrets", () => {
    const both = { ...valid, ...worker };
    expect(parseEnv(both)).not.toHaveProperty("SMTP_URL");
    expect(parseWorkerEnv(both)).not.toHaveProperty("BETTER_AUTH_SECRET");
  });
});
