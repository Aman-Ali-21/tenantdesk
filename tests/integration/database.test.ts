import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase as connect } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { setupRoles } from "@/db/setup-roles";
import { createDatabase, startPostgres, withClient, type DatabaseUrls } from "./postgres";

let container: StartedPostgreSqlContainer;

beforeAll(async () => {
  container = await startPostgres();
});

afterAll(async () => {
  await container?.stop();
});

describe("a database that has been set up and migrated", () => {
  let urls: DatabaseUrls;

  beforeAll(async () => {
    urls = await createDatabase(container, "ready");
    await setupRoles(urls);
    await runMigrations(urls.owner);
  });

  it("connects the app as an unprivileged role that owns nothing", async () => {
    await withClient(urls.app, async (client) => {
      const role = await client.query(
        `select rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
         from pg_roles where rolname = current_user`,
      );
      expect(role.rows).toEqual([
        {
          rolname: "tenantdesk_app",
          rolsuper: false,
          rolbypassrls: false,
          rolcreaterole: false,
          rolcreatedb: false,
          rolreplication: false,
        },
      ]);
      const memberships = await client.query(
        "select 1 from pg_auth_members where member = current_user::regrole",
      );
      expect(memberships.rowCount).toBe(0);
      const owned = await client.query("select 1 from pg_class where relowner = current_user::regrole");
      expect(owned.rowCount).toBe(0);
    });
  });

  it("gives the migration role no superuser or bypass rights", async () => {
    const result = await withClient(urls.owner, (client) =>
      client.query("select rolsuper, rolbypassrls from pg_roles where rolname = current_user"),
    );
    expect(result.rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
  });

  it("applies row-level security to the app, which cannot switch it off", async () => {
    await withClient(urls.owner, (client) =>
      client.query(`
        create table rls_probe (org_id text not null);
        alter table rls_probe enable row level security;
        create policy tenant on rls_probe using (org_id = current_setting('app.org_id', true));
        insert into rls_probe values ('org-a'), ('org-b');
      `),
    );
    await withClient(urls.app, async (client) => {
      expect((await client.query("select * from rls_probe")).rows).toEqual([]);
      await client.query("begin");
      await client.query("select set_config('app.org_id', 'org-a', true)");
      expect((await client.query("select * from rls_probe")).rows).toEqual([{ org_id: "org-a" }]);
      await client.query("rollback");
      await expect(
        client.query("alter table rls_probe disable row level security"),
      ).rejects.toThrow(/must be owner/);
    });
  });

  it("lets the app read and write rows but not change the schema", async () => {
    await withClient(urls.owner, (client) =>
      client.query("create table access_probe (id serial primary key, name text)"),
    );
    await withClient(urls.app, async (client) => {
      await client.query("insert into access_probe (name) values ('a')");
      await client.query("update access_probe set name = 'b'");
      expect((await client.query("select name from access_probe")).rows).toEqual([{ name: "b" }]);
      await client.query("delete from access_probe");
      await expect(client.query("create table app_table (id int)")).rejects.toThrow(/permission denied/);
      await expect(client.query("truncate access_probe")).rejects.toThrow(/permission denied/);
    });
  });

  it("makes the vector type available to the app", async () => {
    const result = await withClient(urls.app, (client) =>
      client.query("select '[1,0]'::vector <-> '[1,3]'::vector as distance"),
    );
    expect(result.rows).toEqual([{ distance: 3 }]);
  });

  it("can repeat setup and migrations safely", async () => {
    await setupRoles(urls);
    await expect(runMigrations(urls.owner)).resolves.toBeUndefined();
  });

  it("keeps serving after an idle connection is dropped", async () => {
    const lost: Error[] = [];
    const database = connect(urls.app, { onIdleError: (error) => lost.push(error) });
    try {
      const { rows } = await database.db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      await withClient(urls.admin, (client) =>
        client.query("select pg_terminate_backend($1)", [rows[0]?.pid]),
      );
      await expect.poll(() => lost.length).toBe(1);
      const next = await database.db.execute(sql`select 1 as ok`);
      expect(next.rows).toEqual([{ ok: 1 }]);
    } finally {
      await database.close();
    }
  });
});

describe("migrations", () => {
  it("run once when two processes start together", async () => {
    const urls = await createDatabase(container, "concurrent");
    await setupRoles(urls);
    await Promise.all([runMigrations(urls.owner), runMigrations(urls.owner)]);
    const applied = await withClient(urls.owner, (client) =>
      client.query("select hash, count(*)::int as times from drizzle.__drizzle_migrations group by hash"),
    );
    expect(applied.rows.length).toBeGreaterThan(0);
    expect(applied.rows.every((row) => row.times === 1)).toBe(true);
  });
});

describe("setupRoles", () => {
  it("refuses an app role that could bypass row-level security", async () => {
    const urls = await createDatabase(container, "privileged");
    await setupRoles(urls);
    await withClient(urls.admin, (client) => client.query("alter role tenantdesk_app bypassrls"));
    try {
      await expect(setupRoles(urls)).rejects.toThrow(/tenantdesk_app/);
    } finally {
      await withClient(urls.admin, (client) => client.query("alter role tenantdesk_app nobypassrls"));
    }
  });

  it("refuses URLs that use other role names", async () => {
    const urls = await createDatabase(container, "misnamed");
    await expect(setupRoles({ ...urls, app: urls.admin })).rejects.toThrow(/tenantdesk_app/);
  });
});
