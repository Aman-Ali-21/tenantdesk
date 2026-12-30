import { and, asc, eq } from "drizzle-orm";
import { memberships, organisations, users, type MemberRole } from "@/db/schema";
import type { TenantContext, UserContext } from "@/db/tenant";

// Each query filters by organisation itself. Row-level security is the second layer, not the only one.

/** Creates the tenant's own row, so call it with a newly generated organisation ID. */
export async function createOrganisation(
  { orgId, tx }: TenantContext,
  input: { name: string; slug: string; ownerId: string },
): Promise<void> {
  await tx.insert(organisations).values({ id: orgId, name: input.name, slug: input.slug });
  await tx.insert(memberships).values({ orgId, userId: input.ownerId, role: "owner" });
}

export async function findOrganisation({ orgId, tx }: TenantContext) {
  const [organisation] = await tx.select().from(organisations).where(eq(organisations.id, orgId));
  return organisation;
}

export function listOrganisationsForUser({ userId, tx }: UserContext) {
  return tx
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(organisations, eq(organisations.id, memberships.orgId))
    .where(eq(memberships.userId, userId))
    .orderBy(asc(organisations.name), asc(organisations.id));
}

export async function addMember(
  { orgId, tx }: TenantContext,
  member: { userId: string; role: MemberRole },
): Promise<void> {
  await tx.insert(memberships).values({ orgId, ...member });
}

export async function findMember({ orgId, tx }: TenantContext, userId: string) {
  const [member] = await tx
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
  return member;
}

export function listMembers({ orgId, tx }: TenantContext) {
  return tx
    .select({
      userId: memberships.userId,
      role: memberships.role,
      name: users.name,
      email: users.email,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, orgId))
    .orderBy(asc(users.name), asc(users.id));
}

/** Returns whether the person was a member. */
export async function removeMember({ orgId, tx }: TenantContext, userId: string): Promise<boolean> {
  const result = await tx
    .delete(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
  return result.rowCount === 1;
}
