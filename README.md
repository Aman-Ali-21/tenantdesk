# TenantDesk

[![CI](https://github.com/Aman-Ali-21/tenantdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/Aman-Ali-21/tenantdesk/actions/workflows/ci.yml)

A multi-tenant AI support desk. A company uploads its documents, customers chat with an AI that answers only from those documents with citations, and unsure cases go to a human.

**Status:** the foundation is ready (Phase 0), and sign-in works through the API but has no pages yet (Phase 1). It is not deployed.

## Run everything

Needs only Docker:

```
docker compose up --build
```

Then open http://localhost:3000. Emails are not delivered: they appear in a test inbox at http://localhost:8025. This starts Postgres, Redis, the inbox, the web app and the worker, after creating the database roles and applying migrations. If port 3000 is busy, set `WEB_PORT`. `docker compose down` stops everything and keeps the data.

## Develop

Needs Node 24, pnpm 12 and Docker. Only Postgres, Redis and the test inbox run in Docker, which is lighter and reloads code as you edit:

```
pnpm install
cp .env.example .env
docker compose up --detach --wait postgres redis mailpit
pnpm db:setup
pnpm db:migrate
pnpm dev
```

Run `pnpm dev:worker` in a second terminal. Startup stops with a list of problems if a variable in `.env` is missing or invalid.

| Endpoint | Meaning |
|---|---|
| `/api/auth/*` | Sign-up, email confirmation, sign-in, sign-out and password reset |
| `GET /api/health` | The web process is running |
| `GET /api/health/ready` | Postgres and Redis also respond; returns 503 if not |

## Checks

```
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

Integration tests start their own temporary Postgres, Redis and mail server in Docker.

Browser tests (`pnpm test:e2e`) need the app running first. Install their browser once with `pnpm exec playwright install --only-shell chromium`, and set `E2E_BASE_URL` if the app is not on port 3000.

CI runs all of these on every pull request, plus dependency and secret scans.

## Database

Docker Compose runs setup and migrations by itself. These commands are for development and hosted databases.

| Command | Purpose | Connects as |
|---|---|---|
| `pnpm db:setup` | Create both database roles and install pgvector. Run once per database; safe to repeat. | Administrator |
| `pnpm db:migrate` | Apply migrations | `tenantdesk_owner` |
| `pnpm db:generate` | Write a migration after a schema change | No connection |

Web and worker connect as `tenantdesk_app`, which owns no tables and cannot bypass row-level security.

## Docs

- [Build guide](docs/BUILD_GUIDE.md): requirements and standards
- [Architecture](docs/ARCHITECTURE.md): how it works today
- [Decision records](docs/adr/): why it is built this way
- [Phase 0 plan](docs/PLAN.md) and [Phase 1 plan](docs/PLAN-PHASE-1.md): tasks and open decisions
