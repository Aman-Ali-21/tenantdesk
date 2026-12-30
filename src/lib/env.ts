import { z } from "zod";

/** Password used by .env.example and Docker Compose. Never valid once deployed. */
const LOCAL_PASSWORD = "tenantdesk_local";

// Required, with no default: a deployment that forgot it must not be treated as local.
const appEnv = z.enum(["local", "preview", "production"]);
const postgresUrl = z.url({ protocol: /^postgres(ql)?$/, error: "must be a postgres:// URL" });
const redisUrl = z.url({ protocol: /^rediss?$/, error: "must be a redis:// or rediss:// URL" });

const smtpUrl = z.url({ protocol: /^smtps?$/, error: "must be an smtp:// or smtps:// URL" });
// One plain address, or a name followed by one address in angle brackets.
const emailFrom = z
  .string()
  .regex(/^(?:[^\r\n<>,"@]+ <[^\s<>,"@]+@[^\s<>,"@]+>|[^\s<>,"@]+@[^\s<>,"@]+)$/, {
    error: "must look like: Name <address@example.com>",
  });

/** Web and worker. They never receive the owner or admin database URLs. */
const sharedEnvSchema = z.object({
  APP_ENV: appEnv,
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
});

/** Only the web process signs people in, so only it receives the secret behind session cookies. */
const envSchema = sharedEnvSchema
  .extend({
    BETTER_AUTH_SECRET: z.string().min(32, { error: "must have at least 32 characters" }),
    APP_URL: z
      .url({ protocol: /^https?$/, error: "must be an http:// or https:// URL" })
      .refine((url) => new URL(url).href === `${new URL(url).origin}/`, {
        error: "must not contain a path",
        abort: true,
      })
      .transform((url) => new URL(url).origin),
    CLIENT_IP_HEADER: z.string().regex(/^[a-z0-9-]+$/i, { error: "must be a header name" }),
  })
  .refine((env) => env.APP_ENV === "local" || env.APP_URL.startsWith("https://"), {
    path: ["APP_URL"],
    error: "must use https outside APP_ENV=local",
  });

/** Only the worker sends emails, so only it receives the mail server's credentials. */
const workerEnvSchema = sharedEnvSchema.extend({
  SMTP_URL: smtpUrl,
  EMAIL_FROM: emailFrom,
});

const migrationEnvSchema = z.object({
  APP_ENV: appEnv,
  MIGRATION_DATABASE_URL: postgresUrl,
});

const setupEnvSchema = z.object({
  APP_ENV: appEnv,
  ADMIN_DATABASE_URL: postgresUrl,
  MIGRATION_DATABASE_URL: postgresUrl,
  DATABASE_URL: postgresUrl,
});

export type Env = z.infer<typeof envSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;
type EnvSource = Record<string, string | undefined>;

export class EnvValidationError extends Error {
  override readonly name = "EnvValidationError";
}

function parseWith<T extends { APP_ENV: string }>(schema: z.ZodType<T>, source: EnvSource): T {
  const result = schema.safeParse(source);
  // List names and reasons only. Values may be secrets.
  const problems = result.success
    ? localPasswordProblems(result.data)
    : result.error.issues.map((issue) => {
        const name = issue.path.join(".");
        return `${name}: ${source[name] === undefined ? "is missing" : issue.message}`;
      });
  if (!result.success || problems.length > 0) {
    const list = problems.map((problem) => `  - ${problem}`).join("\n");
    throw new EnvValidationError(`Invalid environment variables:\n${list}`);
  }
  return result.data;
}

function localPasswordProblems(env: { APP_ENV: string }): string[] {
  if (env.APP_ENV === "local") return [];
  return Object.entries(env)
    .filter(([, value]) => String(value).includes(LOCAL_PASSWORD))
    .map(([name]) => `${name}: uses the local development password outside APP_ENV=local`);
}

export const parseEnv = (source: EnvSource) => parseWith(envSchema, source);
export const parseWorkerEnv = (source: EnvSource) => parseWith(workerEnvSchema, source);
export const parseMigrationEnv = (source: EnvSource) => parseWith(migrationEnvSchema, source);
export const parseSetupEnv = (source: EnvSource) => parseWith(setupEnvSchema, source);

let cached: Env | undefined;

/** Parsed on first use, so that builds and tests can import this file without a full environment. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
