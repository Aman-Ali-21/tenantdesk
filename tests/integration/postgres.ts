import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Client } from "pg";

export type DatabaseUrls = { admin: string; owner: string; app: string };

/** Same image as production, so that extension and row-level security behaviour match. */
export function startPostgres(): Promise<StartedPostgreSqlContainer> {
  return new PostgreSqlContainer("pgvector/pgvector:1.0.0-pg18").start();
}

/** Creates an empty database, so each group of tests starts clean without a new container. */
export async function createDatabase(
  container: StartedPostgreSqlContainer,
  name: string,
): Promise<DatabaseUrls> {
  await withClient(container.getConnectionUri(), (client) =>
    client.query(`create database ${client.escapeIdentifier(name)}`),
  );
  const urlFor = (username?: string, password?: string) => {
    const url = new URL(container.getConnectionUri());
    url.pathname = `/${name}`;
    if (username) url.username = username;
    if (password) url.password = password;
    return url.href;
  };
  return {
    admin: urlFor(),
    owner: urlFor("tenantdesk_owner", "owner p@ss'word"),
    app: urlFor("tenantdesk_app", "app p@ss'word"),
  };
}

export async function withClient<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}
