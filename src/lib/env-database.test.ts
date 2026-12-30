import { describe, expect, it } from "vitest";
import { parseMigrationEnv, parseSetupEnv } from "./env";

const deployed = {
  APP_ENV: "production",
  ADMIN_DATABASE_URL: "postgres://admin:hunter2@db/tenantdesk",
  MIGRATION_DATABASE_URL: "postgres://tenantdesk_owner:hunter2@db/tenantdesk",
  DATABASE_URL: "postgres://tenantdesk_app:hunter2@db/tenantdesk",
};

describe("database script environments", () => {
  it("accepts valid settings", () => {
    expect(parseSetupEnv(deployed)).toEqual(deployed);
    expect(parseMigrationEnv(deployed).MIGRATION_DATABASE_URL).toBe(deployed.MIGRATION_DATABASE_URL);
  });

  it("names a missing variable without printing other values", () => {
    const rest = { ...deployed, MIGRATION_DATABASE_URL: undefined };
    expect(() => parseMigrationEnv(rest)).toThrow(/MIGRATION_DATABASE_URL: is missing/);
    expect(() => parseSetupEnv(rest)).toThrow(/^(?!.*hunter2)/s);
  });

  it("rejects the local password once deployed", () => {
    const local = "postgres://tenantdesk_owner:tenantdesk_local@db/tenantdesk";
    const source = { ...deployed, MIGRATION_DATABASE_URL: local };
    expect(() => parseMigrationEnv(source)).toThrow(/MIGRATION_DATABASE_URL: uses the local/);
    expect(() => parseSetupEnv(source)).toThrow(/MIGRATION_DATABASE_URL: uses the local/);
  });
});
