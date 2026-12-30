import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase as connect, type Database } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { invites, memberships, organisations, users } from "@/db/schema";
import { setupRoles } from "@/db/setup-roles";
import { withTenant, withUser, type TenantContext } from "@/db/tenant";
import * as inviteRepository from "@/modules/orgs/invite-repository";
import * as orgRepository from "@/modules/orgs/repository";
import { createDatabase, startPostgres, withClient, type DatabaseUrls } from "./postgres";

type Org = { id: string; slug: string; ownerId: string; agentId: string; inviteId: string; tokenHash: string };

const HOUR_MS = 60 * 60 * 1_000;
const inAnHour = () => new Date(Date.now() + HOUR_MS);

let container: StartedPostgreSqlContainer;
let urls: DatabaseUrls;
let database: Database;
/** The table owner, to whom row-level security does not apply. */
let unprotected: Database;
let a: Org;
let b: Org;

beforeAll(async () => {
  container = await startPostgres();
  urls = await createDatabase(container, "isolation");
  await setupRoles(urls);
  await runMigrations(urls.owner);
  database = connect(urls.app, { onIdleError: () => {} });
  unprotected = connect(urls.owner, { onIdleError: () => {} });
  a = await seedOrg("alpha");
  b = await seedOrg("beta");
});

afterAll(async () => {
  await database?.close();
  await unprotected?.close();
  await container?.stop();
});

async function seedUser(name: string): Promise<string> {
  const [user] = await database.db
    .insert(users)
    .values({ name, email: `${name}@example.com` })
    .returning({ id: users.id });
  if (!user) throw new Error("user was not created");
  return user.id;
}

async function seedOrg(slug: string): Promise<Org> {
  const ownerId = await seedUser(`${slug}-owner`);
  const agentId = await seedUser(`${slug}-agent`);
  const id = crypto.randomUUID();
  const tokenHash = `${slug}-hash`;
  const inviteId = await withTenant(database, id, async (tenant) => {
    await orgRepository.createOrganisation(tenant, { name: slug, slug, ownerId });
    await orgRepository.addMember(tenant, { userId: agentId, role: "agent" });
    const invite = await inviteRepository.createInvite(tenant, {
      email: `${slug}-new@example.com`,
      role: "agent",
      tokenHash,
      expiresAt: inAnHour(),
      createdBy: ownerId,
    });
    return invite.id;
  });
  return { id, slug, ownerId, agentId, inviteId, tokenHash };
}

const inA = <T>(work: (tenant: TenantContext) => Promise<T>) => withTenant(database, a.id, work);
const inB = <T>(work: (tenant: TenantContext) => Promise<T>) => withTenant(database, b.id, work);

describe.each([
  { name: "with row-level security", connection: () => database },
  { name: "by their own filters alone", connection: () => unprotected },
])("repositories, $name", ({ connection }) => {
  const inA = <T>(work: (tenant: TenantContext) => Promise<T>) => withTenant(connection(), a.id, work);

  it("return only the current organisation's data", async () => {
    await inA(async (tenant) => {
      expect(await orgRepository.findOrganisation(tenant)).toMatchObject({ id: a.id, slug: "alpha" });
      const members = await orgRepository.listMembers(tenant);
      expect(members.map((member) => member.userId).sort()).toEqual([a.ownerId, a.agentId].sort());
      expect((await inviteRepository.listPendingInvites(tenant)).map((invite) => invite.id)).toEqual([
        a.inviteId,
      ]);
    });
  });

  it("cannot find or change another organisation's rows by ID", async () => {
    await inA(async (tenant) => {
      expect(await orgRepository.findMember(tenant, b.ownerId)).toBeUndefined();
      expect(await orgRepository.removeMember(tenant, b.agentId)).toBe(false);
      expect(await inviteRepository.deleteInvite(tenant, b.inviteId)).toBe(false);
      expect(await inviteRepository.consumeInvite(tenant, b.tokenHash)).toBeUndefined();
    });
    await inB(async (tenant) => {
      expect(await orgRepository.listMembers(tenant)).toHaveLength(2);
      expect(await inviteRepository.listPendingInvites(tenant)).toHaveLength(1);
    });
  });

  it("list every organisation a person belongs to, and no other", async () => {
    await inB((tenant) => orgRepository.addMember(tenant, { userId: a.ownerId, role: "agent" }));
    try {
      const both = await withUser(connection(), a.ownerId, orgRepository.listOrganisationsForUser);
      expect(both).toEqual([
        { id: a.id, name: "alpha", slug: "alpha", role: "owner" },
        { id: b.id, name: "beta", slug: "beta", role: "agent" },
      ]);
      const one = await withUser(connection(), b.ownerId, orgRepository.listOrganisationsForUser);
      expect(one.map((org) => org.slug)).toEqual(["beta"]);
    } finally {
      await inB((tenant) => orgRepository.removeMember(tenant, a.ownerId));
    }
  });
});

describe("the database, when a query forgets its organisation filter", () => {
  it("still returns only the current organisation's rows", async () => {
    await inA(async ({ tx }) => {
      expect((await tx.select().from(organisations)).map((row) => row.id)).toEqual([a.id]);
      expect(new Set((await tx.select().from(memberships)).map((row) => row.orgId))).toEqual(new Set([a.id]));
      expect(new Set((await tx.select().from(invites)).map((row) => row.orgId))).toEqual(new Set([a.id]));
    });
  });

  it("changes and deletes only the current organisation's rows", async () => {
    const before = await withClient(urls.admin, (client) =>
      client.query("select org_id, user_id, role from memberships where org_id = $1 order by user_id", [b.id]),
    );
    const rollback = new Error("undo");
    await expect(
      inA(async ({ tx }) => {
        expect((await tx.update(organisations).set({ name: "taken" })).rowCount).toBe(1);
        expect((await tx.update(memberships).set({ role: "owner" })).rowCount).toBe(2);
        expect((await tx.delete(invites)).rowCount).toBe(1);
        expect((await tx.delete(memberships)).rowCount).toBe(2);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    const after = await withClient(urls.admin, (client) =>
      client.query("select org_id, user_id, role from memberships where org_id = $1 order by user_id", [b.id]),
    );
    expect(after.rows).toEqual(before.rows);
    expect(after.rowCount).toBe(2);
  });

  it("refuses to insert into or move rows to another organisation", async () => {
    const refused = { cause: { message: expect.stringMatching(/row-level security/) } };
    await expect(
      inA(({ tx }) => tx.insert(memberships).values({ orgId: b.id, userId: a.ownerId, role: "owner" })),
    ).rejects.toMatchObject(refused);
    await expect(inA(({ tx }) => tx.update(memberships).set({ orgId: b.id }))).rejects.toMatchObject(refused);
    await expect(inA(({ tx }) => tx.update(invites).set({ orgId: b.id }))).rejects.toMatchObject(refused);
  });

  it("returns nothing without an organisation, even on a connection that just had one", async () => {
    const single = connect(urls.app, { onIdleError: () => {}, maxConnections: 1 });
    try {
      const pid = sql<{ pid: number }>`select pg_backend_pid() as pid`;
      const during = await withTenant(single, a.id, async ({ tx }) => {
        expect(await tx.select().from(memberships)).toHaveLength(2);
        return (await tx.execute(pid)).rows;
      });
      expect((await single.db.execute(pid)).rows).toEqual(during);
      expect(await single.db.select().from(organisations)).toEqual([]);
      expect(await single.db.select().from(memberships)).toEqual([]);
      expect(await single.db.select().from(invites)).toEqual([]);
    } finally {
      await single.close();
    }
  });

  it("keeps organisations apart when requests run at the same time", async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, index) => {
        const org = index % 2 === 0 ? a : b;
        return withTenant(database, org.id, async ({ tx }) => {
          await tx.execute(sql`select pg_sleep(0.01)`);
          const rows = await tx.select({ id: organisations.id }).from(organisations);
          return rows.length === 1 && rows[0]?.id === org.id;
        });
      }),
    );
    expect(results.every(Boolean)).toBe(true);
  });
});

describe("a signed-in person without a chosen organisation", () => {
  it("can read their own memberships but change nothing", async () => {
    await withUser(database, a.agentId, async ({ tx }) => {
      expect((await tx.select().from(memberships)).map((row) => row.userId)).toEqual([a.agentId]);
      expect(await tx.select().from(invites)).toEqual([]);
      expect((await tx.update(memberships).set({ role: "owner" })).rowCount).toBe(0);
      expect((await tx.delete(memberships)).rowCount).toBe(0);
      expect((await tx.update(organisations).set({ name: "taken" })).rowCount).toBe(0);
    });
  });
});

describe("invites", () => {
  it("reveal only an organisation ID for a known token hash", async () => {
    expect(await inviteRepository.findOrgIdByTokenHash(database, a.tokenHash)).toBe(a.id);
    expect(await inviteRepository.findOrgIdByTokenHash(database, "unknown")).toBeUndefined();
  });

  it("can be used once, even by two people at the same moment", async () => {
    await inA((tenant) =>
      inviteRepository.createInvite(tenant, {
        email: "race@example.com",
        role: "agent",
        tokenHash: "race-hash",
        expiresAt: inAnHour(),
        createdBy: a.ownerId,
      }),
    );
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => inA((tenant) => inviteRepository.consumeInvite(tenant, "race-hash"))),
    );
    expect(attempts.filter(Boolean)).toEqual([{ email: "race@example.com", role: "agent" }]);
  });

  it("cannot be used after they expire", async () => {
    await inA((tenant) =>
      inviteRepository.createInvite(tenant, {
        email: "late@example.com",
        role: "agent",
        tokenHash: "late-hash",
        expiresAt: new Date(Date.now() - 1_000),
        createdBy: a.ownerId,
      }),
    );
    expect(await inA((tenant) => inviteRepository.consumeInvite(tenant, "late-hash"))).toBeUndefined();
  });

  it("replace an earlier unused invite for the same email", async () => {
    const invite = (tokenHash: string) =>
      inA((tenant) =>
        inviteRepository.createInvite(tenant, {
          email: "again@example.com",
          role: "agent",
          tokenHash,
          expiresAt: inAnHour(),
          createdBy: a.ownerId,
        }),
      );
    await invite("again-1");
    await invite("again-2");
    expect(await inviteRepository.findOrgIdByTokenHash(database, "again-1")).toBeUndefined();
    expect(await inviteRepository.findOrgIdByTokenHash(database, "again-2")).toBe(a.id);
  });
});

describe("tenant context", () => {
  it("rejects anything that is not an organisation ID", async () => {
    await expect(withTenant(database, "alpha", async () => 1)).rejects.toThrow();
    await expect(withTenant(database, "", async () => 1)).rejects.toThrow();
  });

  it("is required by every repository function", () => {
    // @ts-expect-error A plain database connection must not be accepted.
    const misuse = () => orgRepository.listMembers(database);
    expect(misuse).toBeTypeOf("function");
  });
});

describe("every table with org_id, now and in future", () => {
  it("has row-level security, a policy for the app and an index on org_id", async () => {
    const { rows } = await withClient(urls.admin, (client) =>
      client.query<{ name: string; secured: boolean; policies: number; indexed: boolean }>(`
        select c.relname as name,
               c.relrowsecurity as secured,
               (select count(*)::int from pg_policies p
                 where p.schemaname = 'public' and p.tablename = c.relname
                   and 'tenantdesk_app' = any (p.roles)
                   and p.qual like '%current_org_id()%') as policies,
               exists (select 1 from pg_index i
                 where i.indrelid = c.oid and i.indkey[0] = a.attnum and i.indpred is null) as indexed
        from pg_class c
        join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        order by c.relname`),
    );
    expect(rows.map((row) => row.name)).toEqual(expect.arrayContaining(["invites", "memberships"]));
    for (const row of rows) {
      expect(row, `table ${row.name}`).toMatchObject({ secured: true, indexed: true });
      expect(row.policies, `policies on ${row.name}`).toBeGreaterThan(0);
    }
  });

  it("lists every table that is deliberately not protected", async () => {
    const { rows } = await withClient(urls.admin, (client) =>
      client.query<{ name: string }>(
        `select relname as name from pg_class
         where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity
         order by relname`,
      ),
    );
    expect(rows.map((row) => row.name)).toEqual(["accounts", "sessions", "users", "verifications"]);
  });
});
