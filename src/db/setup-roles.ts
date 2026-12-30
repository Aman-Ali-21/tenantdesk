import { Client } from "pg";

const OWNER_ROLE = "tenantdesk_owner";
const APP_ROLE = "tenantdesk_app";

/**
 * Prepares an empty database, using an administrator connection. Safe to repeat.
 * Passwords come from the URLs, so each one is defined in a single place.
 */
export async function setupRoles(urls: { admin: string; owner: string; app: string }): Promise<void> {
  const ownerPassword = passwordFor(OWNER_ROLE, urls.owner);
  const appPassword = passwordFor(APP_ROLE, urls.app);

  const client = new Client({ connectionString: urls.admin, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query("begin");
    await saveRole(client, OWNER_ROLE, ownerPassword);
    await saveRole(client, APP_ROLE, appPassword);
    const { rows } = await client.query<{ name: string }>("select current_database() as name");
    const database = client.escapeIdentifier(rows[0]?.name ?? "");
    await client.query(`
      grant connect, create on database ${database} to ${OWNER_ROLE};
      grant connect on database ${database} to ${APP_ROLE};
      grant usage, create on schema public to ${OWNER_ROLE};
      grant usage on schema public to ${APP_ROLE};
      -- Only an administrator may install this extension, so a migration cannot.
      create extension if not exists vector;
    `);
    await client.query("commit");
  } finally {
    // Closing the connection also rolls back an unfinished transaction.
    await client.end();
  }
}

function passwordFor(role: string, url: string): string {
  const { username, password } = new URL(url);
  if (decodeURIComponent(username) !== role) {
    throw new Error(`Expected a database URL for the role ${role}`);
  }
  if (!password) throw new Error(`The database URL for ${role} has no password`);
  return decodeURIComponent(password);
}

async function saveRole(client: Client, role: string, password: string): Promise<void> {
  const existing = await client.query<{ unsafe: boolean }>(
    `select rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication
       or exists (select 1 from pg_auth_members where member = pg_roles.oid) as unsafe
     from pg_roles where rolname = $1`,
    [role],
  );
  if (existing.rows[0]?.unsafe) {
    throw new Error(`The role ${role} has extra privileges that would weaken tenant isolation`);
  }
  // New roles have no special privileges by default. Role statements do not accept parameters.
  const verb = existing.rowCount === 0 ? "create" : "alter";
  await client.query(`${verb} role ${role} login password ${client.escapeLiteral(password)}`);
}
