import { sql, type SQL } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const appRole = pgRole("tenantdesk_app").existing();

// The sub-select makes Postgres read the setting once per query, not once per row.
const currentOrgId = sql`(select current_org_id())`;
const currentUserId = sql`(select current_app_user_id())`;

/** Every tenant table needs this policy and an index that starts with org_id. */
const orgPolicy = (orgId: AnyPgColumn) => {
  const matches: SQL = sql`${orgId} = ${currentOrgId}`;
  return pgPolicy("org_isolation", { for: "all", to: appRole, using: matches, withCheck: matches });
};

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = timestamp("updated_at", { withTimezone: true })
  .notNull()
  .defaultNow()
  .$onUpdate(() => new Date());

export const memberRole = pgEnum("member_role", ["owner", "agent"]);
export type MemberRole = (typeof memberRole.enumValues)[number];

/** Not tenant data: one person can belong to several organisations. Columns follow Better Auth. */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt,
  updatedAt,
});

/** The next three tables hold sign-in data. Only the auth module may use them. */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Not enough to sign in: the cookie also carries a signature made with BETTER_AUTH_SECRET.
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt,
    updatedAt,
  },
  (table) => [index("sessions_user_id_index").on(table.userId)],
);

/** One row per way of signing in. With only passwords in use, the provider columns stay empty. */
export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    accountId: text("account_id").notNull(),
    // A salted scrypt hash.
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    createdAt,
    updatedAt,
  },
  (table) => [
    index("accounts_user_id_index").on(table.userId),
    uniqueIndex("accounts_provider_account").on(table.providerId, table.accountId),
  ],
);

/** Password reset links. The identifier is a hash of the token. */
export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt,
    updatedAt,
  },
  (table) => [index("verifications_identifier_index").on(table.identifier)],
);

export const memberships = pgTable(
  "memberships",
  {
    orgId: uuid("org_id")
      .notNull()
      .references((): AnyPgColumn => organisations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    createdAt,
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.userId] }),
    index("memberships_user_id_index").on(table.userId),
    orgPolicy(table.orgId),
    // Lets a person list their organisations before choosing one.
    pgPolicy("own_memberships", {
      for: "select",
      to: appRole,
      using: sql`${table.userId} = ${currentUserId}`,
    }),
  ],
);

export const organisations = pgTable(
  "organisations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    plan: text("plan").notNull().default("free"),
    // Zero blocks all AI spending until Phase 3 decides the default cap.
    monthlyCapCents: integer("monthly_cap_cents").notNull().default(0),
    createdAt,
  },
  (table) => [
    check("organisations_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check("organisations_cap_not_negative", sql`${table.monthlyCapCents} >= 0`),
    orgPolicy(table.id),
    pgPolicy("own_organisations", {
      for: "select",
      to: appRole,
      using: sql`${table.id} in (select ${memberships.orgId} from ${memberships} where ${memberships.userId} = ${currentUserId})`,
    }),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: memberRole("role").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt,
  },
  (table) => [
    index("invites_org_id_index").on(table.orgId),
    uniqueIndex("invites_one_unused_per_email").on(table.orgId, table.email).where(sql`${table.usedAt} is null`),
    check("invites_email_lowercase", sql`${table.email} = lower(${table.email})`),
    orgPolicy(table.orgId),
  ],
);
