import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { invites, type MemberRole } from "@/db/schema";
import type { TenantContext } from "@/db/tenant";

/** Replaces an unused invite for the same email, so only the newest link works. */
export async function createInvite(
  { orgId, tx }: TenantContext,
  input: { email: string; role: MemberRole; tokenHash: string; expiresAt: Date; createdBy: string },
): Promise<{ id: string }> {
  await tx
    .delete(invites)
    .where(and(eq(invites.orgId, orgId), eq(invites.email, input.email), isNull(invites.usedAt)));
  const [invite] = await tx
    .insert(invites)
    .values({ orgId, ...input })
    .returning({ id: invites.id });
  if (!invite) throw new Error("The invite was not created");
  return invite;
}

export function listPendingInvites({ orgId, tx }: TenantContext) {
  return tx
    .select({
      id: invites.id,
      email: invites.email,
      role: invites.role,
      expiresAt: invites.expiresAt,
    })
    .from(invites)
    .where(and(eq(invites.orgId, orgId), isNull(invites.usedAt)))
    .orderBy(asc(invites.createdAt), asc(invites.id));
}

/** Returns whether an unused invite existed. Used invites stay as a record. */
export async function deleteInvite({ orgId, tx }: TenantContext, inviteId: string): Promise<boolean> {
  const result = await tx
    .delete(invites)
    .where(and(eq(invites.orgId, orgId), eq(invites.id, inviteId), isNull(invites.usedAt)));
  return result.rowCount === 1;
}

/** Marks an invite as used. A single statement, so two people cannot both succeed. */
export async function consumeInvite({ orgId, tx }: TenantContext, tokenHash: string) {
  const [invite] = await tx
    .update(invites)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(invites.orgId, orgId),
        eq(invites.tokenHash, tokenHash),
        isNull(invites.usedAt),
        gt(invites.expiresAt, sql`now()`),
      ),
    )
    .returning({ email: invites.email, role: invites.role });
  return invite;
}

/** The only query that works without an organisation. See the invite_lookup migration. */
export async function findOrgIdByTokenHash(
  { db }: Database,
  tokenHash: string,
): Promise<string | undefined> {
  const { rows } = await db.execute<{ org_id: string | null }>(
    sql`select find_invite_org_id(${tokenHash}) as org_id`,
  );
  return rows[0]?.org_id ?? undefined;
}
