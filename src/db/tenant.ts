import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./client";

type Transaction = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

declare const verified: unique symbol;

/** Access to one organisation's data. Only withTenant can create it, so it cannot be forgotten. */
export type TenantContext = { readonly orgId: string; readonly tx: Transaction; readonly [verified]: "org" };

/** Read access to one person's own memberships, before an organisation is chosen. */
export type UserContext = { readonly userId: string; readonly tx: Transaction; readonly [verified]: "user" };

const idSchema = z.uuid();

/**
 * Runs work in a transaction limited to one organisation. This does not check whether anyone may
 * access that organisation: the caller must do that first.
 */
export async function withTenant<T>(
  database: Database,
  orgId: string,
  work: (tenant: TenantContext) => Promise<T>,
): Promise<T> {
  const id = idSchema.parse(orgId);
  return database.db.transaction(async (tx) => {
    // "true" limits the setting to this transaction, so a pooled connection cannot leak it.
    await tx.execute(sql`select set_config('app.org_id', ${id}, true)`);
    return work({ orgId: id, tx } as TenantContext);
  });
}

export async function withUser<T>(
  database: Database,
  userId: string,
  work: (user: UserContext) => Promise<T>,
): Promise<T> {
  const id = idSchema.parse(userId);
  return database.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${id}, true)`);
    return work({ userId: id, tx } as UserContext);
  });
}
