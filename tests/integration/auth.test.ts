import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedRedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDatabase as connect, type Database } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { setupRoles } from "@/db/setup-roles";
import { createLogger } from "@/lib/logger";
import { connectForCommands } from "@/lib/redis";
import { createAuth, type Auth } from "@/modules/auth/auth";
import { handleAuthRequest } from "@/modules/auth/handler";
import { findCurrentUser, requireUser } from "@/modules/auth/session";
import type { EmailJob } from "@/modules/email/messages";
import { createDatabase, startPostgres, withClient, type DatabaseUrls } from "./postgres";
import { startRedis } from "./redis";

const APP_URL = "https://app.example.com";
const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "a different long password";

const lines: string[] = [];
const logger = createLogger({ level: "debug", destination: { write: (line) => lines.push(line) } });
const emails: EmailJob[] = [];

let postgres: StartedPostgreSqlContainer;
let redisContainer: StartedRedisContainer;
let urls: DatabaseUrls;
let database: Database;
let redis: ReturnType<typeof connectForCommands>;
let auth: Auth;
let counter = 0;

function buildAuth(appUrl = APP_URL, connection = redis): Auth {
  return createAuth({
    database,
    redis: connection,
    logger,
    secret: "test-secret-that-is-long-enough-to-use",
    appUrl,
    clientIpHeader: "x-real-ip",
    enqueueEmail: async (job) => {
      emails.push(job);
    },
  });
}

beforeAll(async () => {
  [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
  urls = await createDatabase(postgres, "auth");
  await setupRoles(urls);
  await runMigrations(urls.owner);
  database = connect(urls.app, { onIdleError: () => {} });
  redis = connectForCommands(redisContainer.getConnectionUrl(), { onError: () => {} });
  auth = buildAuth();
});

afterAll(async () => {
  redis?.disconnect();
  await database?.close();
  await Promise.all([postgres?.stop(), redisContainer?.stop()]);
});

beforeEach(() => {
  emails.length = 0;
  lines.length = 0;
});

const uniqueEmail = () => `person-${++counter}@example.com`;
/** A new address for each request, so that tests do not use up each other's rate limits. */
const uniqueIp = () => `10.1.${Math.floor(++counter / 250)}.${counter % 250}`;

type Options = { cookie?: string; ip?: string; headers?: Record<string, string>; instance?: Auth };

function send(path: string, body: unknown, options: Options = {}): Promise<Response> {
  return (options.instance ?? auth).handler(
    new Request(`${APP_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: APP_URL,
        "X-Real-IP": options.ip ?? uniqueIp(),
        ...(options.cookie ? { Cookie: options.cookie } : {}),
        ...options.headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

function cookieFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0])
    .join("; ");
}

function tokenFrom(job: EmailJob | undefined): string {
  const token = new URLSearchParams(new URL(job?.url ?? "").hash.slice(1)).get("token");
  if (!token) throw new Error("the email has no token");
  return token;
}

const signUp = (email: string, password = PASSWORD) =>
  send("/sign-up/email", { name: "Person", email, password });
const signIn = (email: string, password = PASSWORD, options?: Options) =>
  send("/sign-in/email", { email, password }, options);
const verify = (token: string) =>
  auth.handler(
    new Request(`${APP_URL}/api/auth/verify-email?token=${token}`, {
      headers: { "X-Real-IP": uniqueIp() },
    }),
  );

async function createVerifiedUser(): Promise<string> {
  const email = uniqueEmail();
  await signUp(email);
  expect((await verify(tokenFrom(emails.at(-1)))).status).toBe(200);
  emails.length = 0;
  return email;
}

async function requestReset(email: string): Promise<string> {
  await send("/request-password-reset", { email });
  return tokenFrom(emails.at(-1));
}

const query = (text: string, values: unknown[] = []) =>
  withClient(urls.admin, async (client) => (await client.query(text, values)).rows);

describe("sign-up", () => {
  it("needs a confirmed email before the first sign-in", async () => {
    const email = uniqueEmail();
    const response = await signUp(email);
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(emails).toMatchObject([{ template: "verify-email", to: email }]);
    // In the fragment, which browsers never send to a server, so it cannot reach an access log.
    expect(emails[0]?.url).toMatch(/^https:\/\/app\.example\.com\/verify-email#token=/);
    const token = tokenFrom(emails[0]);

    expect((await signIn(email)).status).toBe(403);
    expect((await verify(token)).status).toBe(200);
    expect((await signIn(email)).status).toBe(200);
  });

  it("stores the password only as a hash", async () => {
    const email = uniqueEmail();
    await signUp(email);
    const [row] = await query(
      "select a.password from accounts a join users u on u.id = a.user_id where u.email = $1",
      [email],
    );
    expect(row.password).toMatch(/^[0-9a-f]+:[0-9a-f]{128}$/);
    expect(row.password).not.toContain(PASSWORD);
  });

  it("does not reveal that an email already has an account", async () => {
    const existing = await createVerifiedUser();
    const [known, unknown] = [await signUp(existing), await signUp(uniqueEmail())];
    expect(known.status).toBe(unknown.status);
    const [a, b] = [await known.json(), await unknown.json()];
    expect(Object.keys(a.user).sort()).toEqual(Object.keys(b.user).sort());
    expect(a.token).toEqual(b.token);
    // Only the owner of the mailbox is told.
    expect(emails[0]).toMatchObject({ template: "account-exists", to: existing });
    // The second sign-up must not have changed the password.
    expect((await signIn(existing)).status).toBe(200);
  });

  it.each([
    ["a short password", { password: "short77" }],
    ["an empty name", { name: "  " }],
    ["a very long name", { name: "x".repeat(101) }],
  ])("rejects %s", async (_name, change) => {
    const body = { name: "Person", email: uniqueEmail(), password: PASSWORD, ...change };
    expect((await send("/sign-up/email", body)).status).toBe(400);
  });
});

describe("sessions", () => {
  it("use a protected cookie on https", async () => {
    const response = await signIn(await createVerifiedUser());
    const cookies = response.headers.getSetCookie();
    const session = cookies.find((cookie) => cookie.includes("session_token="));
    expect(session).toMatch(/^__Secure-/);
    for (const flag of [/; HttpOnly/i, /; Secure/i, /; SameSite=Lax/i]) {
      expect(session).toMatch(flag);
    }
  });

  it("work on local http, still hidden from scripts", async () => {
    const email = await createVerifiedUser();
    const local = buildAuth("http://localhost:3000");
    const response = await signIn(email, PASSWORD, {
      instance: local,
      headers: { Origin: "http://localhost:3000" },
    });
    const session = response.headers.getSetCookie().find((cookie) => cookie.includes("session_token="));
    expect(session).toMatch(/; HttpOnly/i);
    expect(session).not.toMatch(/; Secure/i);
  });

  it("identify the user on the server until they sign out", async () => {
    const email = await createVerifiedUser();
    const cookie = cookieFrom(await signIn(email));
    const headers = new Headers({ Cookie: cookie });
    expect(await requireUser(auth, headers)).toMatchObject({ email });

    expect((await send("/sign-out", {}, { cookie })).status).toBe(200);
    // The same cookie, as if someone had copied it.
    expect(await findCurrentUser(auth, headers)).toBeUndefined();
    await expect(requireUser(auth, headers)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("cannot be built from the database alone", async () => {
    const email = await createVerifiedUser();
    const signedCookie = cookieFrom(await signIn(email));
    const [row] = await query(
      "select s.token from sessions s join users u on u.id = s.user_id where u.email = $1",
      [email],
    );
    const name = signedCookie.split("=", 1)[0];
    const forged = new Headers({ Cookie: `${name}=${row.token}` });
    expect(await findCurrentUser(auth, forged)).toBeUndefined();
  });

  it("reject a sign-out sent by another website", async () => {
    const cookie = cookieFrom(await signIn(await createVerifiedUser()));
    const response = await send("/sign-out", {}, { cookie, headers: { Origin: "https://evil.example" } });
    expect(response.status).toBe(403);
    expect(await findCurrentUser(auth, new Headers({ Cookie: cookie }))).toBeDefined();
  });
});

describe("password reset", () => {
  it("works once, changes the password and ends every session", async () => {
    const email = await createVerifiedUser();
    const cookies = [cookieFrom(await signIn(email)), cookieFrom(await signIn(email))];
    const token = await requestReset(email);
    expect(emails[0]).toMatchObject({ template: "reset-password", to: email });
    expect(emails[0]?.url).toMatch(/^https:\/\/app\.example\.com\/reset-password#token=/);

    expect((await send("/reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(200);
    for (const cookie of cookies) {
      expect(await findCurrentUser(auth, new Headers({ Cookie: cookie }))).toBeUndefined();
    }
    expect((await signIn(email, PASSWORD)).status).toBe(401);
    expect((await signIn(email, NEW_PASSWORD)).status).toBe(200);
    expect((await send("/reset-password", { token, newPassword: "yet another password" })).status).toBe(400);
  });

  it("works once even when used several times at the same moment", async () => {
    const token = await requestReset(await createVerifiedUser());
    const attempts = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        send("/reset-password", { token, newPassword: `new password number ${index}` }),
      ),
    );
    expect(attempts.filter((response) => response.ok)).toHaveLength(1);
  });

  it("fails after the link expires", async () => {
    const email = await createVerifiedUser();
    const token = await requestReset(email);
    const [{ minutes }] = await query(
      "select extract(epoch from max(expires_at) - now()) / 60 as minutes from verifications",
    );
    expect(Number(minutes)).toBeGreaterThan(25);
    expect(Number(minutes)).toBeLessThanOrEqual(30);
    await query("update verifications set expires_at = now() - interval '1 second'");
    expect((await send("/reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(400);
    expect((await signIn(email)).status).toBe(200);
  });

  it("stores no usable token", async () => {
    const token = await requestReset(await createVerifiedUser());
    const rows = await query("select * from verifications");
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("answers the same for an unknown email", async () => {
    const known = await send("/request-password-reset", { email: await createVerifiedUser() });
    const unknown = await send("/request-password-reset", { email: uniqueEmail() });
    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    expect(emails).toHaveLength(1);
  });

  it("lets a mailbox owner take over an account that a stranger registered", async () => {
    const email = uniqueEmail();
    await signUp(email, "the stranger's password");
    const token = await requestReset(email);
    await send("/reset-password", { token, newPassword: NEW_PASSWORD });
    // Opening the link proved the address, so no second confirmation is needed.
    expect((await signIn(email, NEW_PASSWORD)).status).toBe(200);
    expect((await signIn(email, "the stranger's password")).status).toBe(401);
  });
});

describe("rate limits", () => {
  it("slow down one address", async () => {
    const ip = uniqueIp();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await signIn(uniqueEmail(), "wrong password", { ip })).status);
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });

  it("cannot be avoided with a header that the proxy does not control", async () => {
    const ip = uniqueIp();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const headers = { "X-Forwarded-For": uniqueIp() };
      statuses.push((await signIn(uniqueEmail(), "wrong password", { ip, headers })).status);
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it("stop guessing at one account from many addresses", async () => {
    const email = await createVerifiedUser();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const spelling = i % 2 ? email.toUpperCase() : email;
      statuses.push((await signIn(spelling, "wrong password")).status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("stop filling someone's inbox", async () => {
    const email = await createVerifiedUser();
    for (let i = 0; i < 8; i++) await send("/request-password-reset", { email });
    expect(emails).toHaveLength(5);
  });

  it("keep counts in Redis with an expiry and without the email address", async () => {
    const email = uniqueEmail();
    await signIn(email, "wrong password");
    const keys = await redis.keys("rate-limit:*");
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join()).not.toContain(email);
    for (const key of keys) expect(await redis.pttl(key)).not.toBe(-1);
  });
});

it("refuses sign-in with a normal error when Redis is down", async () => {
  const unreachable = connectForCommands("redis://127.0.0.1:1", { onError: () => {} });
  const request = new Request(`${APP_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: APP_URL, "X-Real-IP": uniqueIp() },
    body: JSON.stringify({ email: await createVerifiedUser(), password: PASSWORD }),
  });
  try {
    const response = await handleAuthRequest(buildAuth(APP_URL, unreachable), request, logger);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: "INTERNAL_ERROR" } });
    expect(lines.join("")).toContain("request failed");
  } finally {
    unreachable.disconnect();
  }
});

it("never logs passwords, tokens or addresses", async () => {
  const email = await createVerifiedUser();
  await signIn(email, "wrong password");
  const token = await requestReset(email);
  await send("/reset-password", { token, newPassword: NEW_PASSWORD });
  await send("/reset-password", { token, newPassword: NEW_PASSWORD });
  await send("/request-password-reset", { email: uniqueEmail() });
  const log = lines.join("");
  expect(log).not.toBe("");
  for (const secret of [email, token, NEW_PASSWORD, "wrong password", "@example.com"]) {
    expect(log).not.toContain(secret);
  }
});
