# TenantDesk: Phase 0 plan

Status: approved by Aman on 2026-12-29. **T1 to T7 and T9 are done. T8 (deploy) is postponed** by Aman until the end of the project. The [Phase 1 plan](PLAN-PHASE-1.md) is waiting for approval.
Source: *Project 1: Multi-tenant AI Support Desk, Build Guide* ("the guide"). Versions checked on 2026-12-29.

## 1. Goal

Phase 0 delivers the repo, Docker setup, CI, environment validation and a deploy skeleton. It contains no product features.

**Exit criterion (guide, section 13):** a fresh clone runs with one command.

That command is `docker compose up --build`. It needs only Docker, with no manual `.env` step, because Compose supplies local-only development values.

Phase 0 passes when all of these are true:

| # | Check | How it is proven |
|---|---|---|
| A1 | A fresh clone starts Postgres, Redis, migrations, web and worker with one command | Clone into an empty folder and run it; CI does the same |
| A2 | `GET /api/health` returns 200; `GET /api/health/ready` returns 200 only if Postgres and Redis respond | Integration tests, including one with a dependency stopped |
| A3 | A job queued by the app is processed by the separate worker, and is retried after a failure | Integration test against real Redis |
| A4 | The app connects as a database role that is not owner or superuser and cannot bypass row-level security | Integration test that queries `pg_roles` |
| A5 | A missing or invalid environment variable stops startup and names the variable without printing its value | Unit test |
| A6 | Lint, typecheck, unit, integration, build and end-to-end tests pass in CI | Green pull request |
| A7 | The web and worker containers run on the chosen host | **Not met.** Postponed with T8 |

## 2. Decisions needed from Aman

| # | Question | Recommendation |
|---|---|---|
| D1 | **Decided: Docker Desktop, installed 2026-12-29.** Originally: how will Docker run on this PC? The PC has 7.9 GB RAM, 20.5 GB free disk, and WSL 2 with Ubuntu. | Docker Desktop, because Testcontainers can then run directly from Windows. Memory and disk are tight, so free some disk first. Alternative: Docker Engine inside Ubuntu, which is lighter but means working inside WSL. |
| D2 | **Postponed, 2026-12-30: deploy at the end.** The worker must run continuously, so a host that only runs short-lived functions is not enough. | One host that runs containers, using the same image for web and worker. Compare prices again when deploying. |
| D3 | **Decided:** [Aman-Ali-21/tenantdesk](https://github.com/Aman-Ali-21/tenantdesk), public. | `gh` is not installed, so Aman opens pull requests from a link. |

T1 and T2 need none of these. T3 to T6 need D1, T7 needs D3 and T8 needs D2.

## 3. Versions

"Latest" does not work for every package. These are the exceptions:

| Package | Latest | Use | Reason |
|---|---|---|---|
| TypeScript | 7.1.2 | **6.0.3** | `eslint-config-next` and `typescript-eslint` require `<6.1.0` |
| ESLint | 10.17.0 | **9.39.5** | `eslint-plugin-react` and `eslint-plugin-import`, used by Next's config, stop at 9. ESLint 9 is marked deprecated on npm, so upgrade once those plugins allow it. |
| Drizzle ORM | 0.45.4 | **0.45.4** | v1 is still a release candidate, but the official docs already describe v1. Check each API against the installed types. |

Everything else uses the current stable release: Node 24, pnpm 12.18.0, Next.js 16.5.3, React 19.3.1, Tailwind 4.3.5, drizzle-kit 0.31.11, pg 8.23.1, BullMQ 6.9.6, ioredis 6.2.0, Zod 4.6.7, pino 10.4.0, Vitest 5.1.2, Testcontainers 12.2.4, Playwright 1.66.1.

Images: `pgvector/pgvector:1.0.0-pg18` and `redis:8.12.2-alpine`.

Two additions are not in the guide's stack:

- **esbuild** bundles the worker and database scripts into plain JavaScript for production.
- **tsx** runs the TypeScript worker and scripts during development.

## 4. Design

- **One image, two processes.** Web runs the Next.js standalone server; the worker runs its own bundle. They are always the same version.
- **Two database roles.** `tenantdesk_owner` runs migrations. `tenantdesk_app` is used by web and worker. Setting this up now means Phase 1 isolation is tested under real conditions.
- **Migrations run as a one-shot container** before web and worker start, so two processes never migrate at once.
- **Redis uses `noeviction` and append-only persistence.** BullMQ requires the first and recommends the second.
- **Two ways to run locally.** Full Compose proves the exit criterion. For daily work, run only Postgres and Redis in Docker and the app on Windows, which suits 8 GB RAM.
- **Standalone output is enabled only in the Docker build**, because it relies on symlinks that can need extra privileges on Windows.

## 5. Tasks

One issue, short branch and squash-merged pull request each. For each task: write tests, implement, run lint, typecheck and tests, then summarise.

| Task | Main files | Tests and acceptance |
|---|---|---|
| **T1 Scaffold** | `package.json`, lockfile, `tsconfig.json`, `eslint.config.mjs`, `next.config.ts`, `src/app/`, `AGENTS.md`, `README.md`, `.gitignore`, `docs/BUILD_GUIDE.md` | Strict TypeScript; lint rejects `any`; lint, typecheck and build pass |
| **T2 Env, logger, errors** | `src/lib/env.ts`, `logger.ts`, `errors.ts`, `.env.example` | A5; secrets are redacted from logs; errors match `{ error: { code, message, requestId } }` with no stack trace |
| **T3 Database** | `src/db/`, `drizzle.config.ts`, first migration enabling `vector`, role setup script | A4; migrations run on an empty database and are safe to repeat |
| **T4 Queue and worker** | `src/lib/queue.ts`, `src/worker/` | A3; the worker finishes its current job on shutdown |
| **T5 Health endpoints** | `src/app/api/health/`, a health service | A2; checks have timeouts; responses reveal no connection details |
| **T6 Docker** | `Dockerfile`, `.dockerignore`, `docker-compose.yml` | A1; containers run as a non-root user; no secrets in the image |
| **T7 CI** | `.github/workflows/ci.yml`, `tests/e2e/smoke.spec.ts` | A6; also dependency and secret scanning |
| **T8 Deploy skeleton** | Host config, `docs/runbook.md` | A7; rollback steps written and tried once |
| **T9 Close the phase** | `docs/ARCHITECTURE.md`, `docs/adr/` | Fresh-clone check repeated; ADRs for the image, database roles and version pins; design explained, then three interview questions |

T2 comes before T3 to T5 because they depend on it. T6 needs T3 to T5.

**Not in Phase 0:** auth, tenant tables, row-level security policies, file storage, AI providers, shadcn/ui components and Sentry. Each arrives with the first phase that uses it. Sentry should be in place before the first public release.

## 6. Gaps in the guide

None of these block Phase 0. Each needs an answer before the phase shown.

| Phase | Gap | Proposed default |
|---|---|---|
| 1 | Password reset and invites need email, but no email service is listed | An email interface, a local fake, and a provider chosen in Phase 1 |
| 1 | Better Auth or Auth.js is left open | Better Auth for identity and sessions only; keep the guide's own `organisations`, `memberships` and `invites` tables |
| 1 | Finding an org by slug, an invite by token or a user's orgs happens before the tenant is known, so row-level security would block it | A few narrow, tested database functions for those lookups only |
| 1 | No endpoint for accepting an invite | Add one |
| 2 | `documents` has no error reason, file type or size | Add those columns |
| 2 | MinIO, the usual local S3 server, was archived in April 2026 | Compare maintained S3-compatible servers in an ADR |
| 2 | The embedding size is fixed in the schema, and pgvector's HNSW index allows 2,000 dimensions for `vector` or 4,000 for `halfvec` | Choose the embedding model before writing the `chunks` migration |
| 3 | Citations can only be verified after text has started streaming | Stream text, but make citations clickable only once verified |
| 3 | Parallel chats could each pass the spend check and together exceed the hard cap | Reserve the estimated cost before each call, then correct it afterwards |
| 3 | "Customer" is listed as a role, but conversations use `visitor_id` | Customers stay anonymous, identified by a signed httpOnly cookie |
| 3 | No endpoint for submitting feedback | Add one |
| 4 | No endpoint for closing a ticket, or for the customer to receive a human reply | Add both; start with polling for replies |
| 6 | Organisations have no billing customer or subscription fields, and `billing_events` has no `org_id` | Add them, allowing an event to be stored before its org is matched |

## 7. Risks

| Risk | Response |
|---|---|
| 8 GB RAM is not enough for Docker, the build and a browser together | Use the lighter daily setup; leave full end-to-end runs to CI |
| Disk fills up with images | Free space before installing Docker; use only the images listed |
| Drizzle v1 is released mid-project | Stay on 0.45 and upgrade in its own pull request |
| Compose development passwords reach production | Production startup rejects the known local values |

## 8. Approval

Approving this plan starts **T1 only**. Aman provides any keys through a local `.env` or the host's secret store, never in chat.
