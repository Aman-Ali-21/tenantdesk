# Architecture

What exists today, during Phase 1. The [build guide](BUILD_GUIDE.md) describes the full product.

```mermaid
flowchart LR
  browser[Browser] --> web[Web: Next.js]
  web -->|tenantdesk_app| postgres[(Postgres + pgvector)]
  web -->|adds jobs| redis[(Redis)]
  redis -->|delivers jobs| worker[Worker]
  setup[Setup, runs once] -->|administrator| postgres
  migrate[Migrate, runs once] -->|tenantdesk_owner| postgres
```

The worker is given the `tenantdesk_app` database URL but does not query Postgres yet. No product code adds jobs yet either: one `ping` job proves that the path works. File storage and the AI provider arrive in Phases 2 and 3.

## Processes

Web, worker, setup and migrate all run from one Docker image with different commands. See [ADR 1](adr/0001-one-image-separate-processes.md).

Start order in Docker Compose: Postgres is healthy, setup creates the roles, migrate applies the schema, then web and worker start once Redis is healthy too.

## Code layout

| Folder | Holds | Rule |
|---|---|---|
| `src/app` | Pages and routes | Routes stay thin: authenticate, validate, call a service, map errors |
| `src/modules` | Business logic, one folder per area | Each module exposes a service |
| `src/db` | Schema, migrations, roles, connection, tenant transactions | Only `client.ts` creates the app's connection pool |
| `src/lib` | Environment, logging, errors, Redis, queue | No business logic |
| `src/worker` | Job processing | Payloads are validated again before use |

## Behaviour worth knowing

**Configuration.** Startup stops if a variable is missing or invalid. The message names the variable and never prints its value. The local development password is refused unless `APP_ENV=local`.

**Logging.** All fields pass through one sanitiser. It hides passwords, tokens, cookies and message text by field name, removes credentials from URLs, and drops the query parameters that database errors include. It cannot recognise customer text written directly into a log message, so always pass such text as a field.

**Errors.** Expected failures are `AppError`, whose message is safe to show. Anything else becomes a generic 500. The response carries a `requestId` that matches the log.

**Database.** Web and worker cannot create tables or switch off row-level security. See [ADR 2](adr/0002-separate-database-roles.md). Migrations take a lock, so two deployments cannot apply the same one twice.

**Tenant isolation.** All access to tenant tables goes through `withTenant` in `src/db/tenant.ts`. Repositories filter by organisation, and Postgres row-level security checks again. To add a tenant table, give it `org_id`, an index that starts with it, and `orgPolicy` from `src/db/schema.ts`. See [ADR 4](adr/0004-tenant-isolation.md).

**Redis.** Web and worker need opposite behaviour in an outage. Web requests fail quickly. The worker waits and reconnects. That is why `src/lib/redis.ts` has two ways to connect.

**Jobs.** A failed job is tried up to 3 times with growing delays. An invalid payload fails at once, because retrying cannot fix it. On shutdown the worker takes no new jobs and has 25 seconds to finish its current ones. A job may run more than once, so every processor must be safe to repeat.

**Health.** `/api/health` ignores dependencies, so a database outage does not cause pointless restarts. `/api/health/ready` returns 503 when Postgres or Redis does not respond.

## Tests

| Kind | Runs against | Command |
|---|---|---|
| Unit | Nothing external | `pnpm test` |
| Integration | Real, temporary Postgres and Redis | `pnpm test:integration` |
| Browser | The full Docker Compose stack | `pnpm test:e2e` |

CI runs all three on every pull request. It also starts the project from a fresh clone, and scans dependencies and git history for problems.
