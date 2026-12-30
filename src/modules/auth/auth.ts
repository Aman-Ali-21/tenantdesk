import { createHash } from "node:crypto";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import { getDatabase, type Database } from "@/db/client";
import { accounts, sessions, users, verifications } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { getLogger, type Logger } from "@/lib/logger";
import { createRateLimiter, type RateLimitRule } from "@/lib/rate-limit";
import { getRedis } from "@/lib/redis";
import type { EmailJob } from "@/modules/email/messages";
import { getEmailQueue } from "@/modules/email/queue";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const RESET_LINK_SECONDS = 30 * MINUTE;
const VERIFY_LINK_SECONDS = HOUR;
const MAX_NAME_LENGTH = 100;

/**
 * Limits per email address, on top of the library's limits per IP address, which someone with many
 * addresses can avoid. They count whether or not the account exists, so they reveal nothing.
 */
const EMAIL_LIMITS: Record<string, RateLimitRule | undefined> = {
  "/sign-in/email": { max: 10, windowSeconds: 15 * MINUTE },
  "/sign-up/email": { max: 5, windowSeconds: HOUR },
  "/request-password-reset": { max: 5, windowSeconds: HOUR },
  "/send-verification-email": { max: 5, windowSeconds: HOUR },
};

type Dependencies = {
  database: Database;
  redis: Redis;
  logger: Logger;
  secret: string;
  appUrl: string;
  /** A header that the host's proxy always overwrites. Clients can fake any other. */
  clientIpHeader: string;
  enqueueEmail: (job: EmailJob) => Promise<unknown>;
};

/** Identity and sessions only. Organisations and roles live in the orgs module. */
export function createAuth(dependencies: Dependencies) {
  const { database, redis, logger, secret, appUrl, clientIpHeader, enqueueEmail } = dependencies;
  const consume = createRateLimiter(redis);

  // Browsers never send the part after "#" to a server, so the token stays out of access logs. The
  // page passes it on after a click, so an email scanner that opens links cannot use it up.
  const linkTo = (page: string, token: string) => `${appUrl}/${page}#token=${encodeURIComponent(token)}`;

  return betterAuth({
    appName: "TenantDesk",
    baseURL: appUrl,
    basePath: "/api/auth",
    secret,
    telemetry: { enabled: false },
    logger: {
      level: "warn",
      // Other arguments can contain personal data, so only errors are kept.
      log: (level, message, ...details: unknown[]) => {
        const err = details.find((detail) => detail instanceof Error);
        logger[level](message, { module: "auth", ...(err ? { err } : {}) });
      },
    },
    database: drizzleAdapter(database.db, {
      provider: "pg",
      schema: { user: users, session: sessions, account: accounts, verification: verifications },
      transaction: true,
    }),
    advanced: {
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: [clientIpHeader] },
      // Explicit, because the library switches these checks off when it detects a test run.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      // Requests do not wait for the queue, so their duration does not reveal who has an account.
      backgroundTasks: { handler: (task) => void task },
    },
    rateLimit: {
      enabled: true,
      customStorage: {
        consume: async (key, rule) => {
          const result = await consume(`ip:${key}`, { max: rule.max, windowSeconds: rule.window });
          return { allowed: result.allowed, retryAfter: result.allowed ? null : result.retryAfterSeconds };
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        await enqueueEmail({ template: "reset-password", to: user.email, url: linkTo("reset-password", token) });
      },
      // Only someone who can read the mailbox gets this far, so the address is confirmed.
      onPasswordReset: async ({ user }) => {
        await database.db.update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
      },
      onExistingUserSignUp: async ({ user }) => {
        await enqueueEmail({ template: "account-exists", to: user.email, url: `${appUrl}/forgot-password` });
      },
    },
    emailVerification: {
      expiresIn: VERIFY_LINK_SECONDS,
      sendOnSignIn: true,
      sendVerificationEmail: async ({ user, token }) => {
        await enqueueEmail({ template: "verify-email", to: user.email, url: linkTo("verify-email", token) });
      },
    },
    verification: { storeIdentifier: "hashed" },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        if (typeof body.name === "string") {
          const name = body.name.trim();
          if (name === "" || name.length > MAX_NAME_LENGTH) {
            throw new APIError("BAD_REQUEST", { message: `Use a name of 1 to ${MAX_NAME_LENGTH} characters` });
          }
        }
        const rule = EMAIL_LIMITS[ctx.path];
        if (!rule || typeof body.email !== "string") return;
        const email = createHash("sha256").update(body.email.trim().toLowerCase()).digest("hex");
        const { allowed } = await consume(`email:${ctx.path}:${email}`, rule);
        if (!allowed) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "Too many attempts. Please try again later." });
        }
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

// Stored globally because Next.js reloads modules during development.
const globalStore = globalThis as typeof globalThis & { tenantdeskAuth?: Auth };

export function getAuth(): Auth {
  const env = getEnv();
  globalStore.tenantdeskAuth ??= createAuth({
    database: getDatabase(),
    redis: getRedis(),
    logger: getLogger(),
    secret: env.BETTER_AUTH_SECRET,
    appUrl: env.APP_URL,
    clientIpHeader: env.CLIENT_IP_HEADER,
    enqueueEmail: (job) => getEmailQueue().enqueueEmail(job),
  });
  return globalStore.tenantdeskAuth;
}
