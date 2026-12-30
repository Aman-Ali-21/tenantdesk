# Project 1: TenantDesk, a Multi-tenant AI Support Desk

Build guide and requirements. Owner: Aman Ali. This document is the single source of truth for the AI coding agent.

## 0. Instructions to the AI agent

- Read this whole document before writing code. Then write docs/PLAN.md for Phase 0 and wait for approval.
- Work one phase at a time and one small task at a time. Never start the next phase until its acceptance criteria pass.
- For each task: restate it, list files to change, write tests, implement, run lint, typecheck and tests, then summarize.
- Never invent an API. Check the official docs for the installed version. Use current stable releases and pin them in the lockfile.
- Never commit secrets, disable a failing test, use any to silence errors, or add a dependency without stating why.
- If a requirement is unclear or conflicts with another, stop and ask.
- After each phase, explain the design decisions to Aman and ask him three interview-style questions about them.

## 1. Product

Problem: small businesses answer the same support questions repeatedly. Solution: a company uploads its documents, customers chat with an AI that answers only from those documents with citations, and unsure cases go to a human.

Roles: Owner (billing, settings, members), Agent (inbox, documents), Customer (chat only, no dashboard).

Out of scope for v1: voice, mobile apps, WhatsApp or email channels, custom model training, live payments.

## 2. Functional requirements

| ID | Requirement | Acceptance criteria |
|---|---|---|
| F1 | Sign up, sign in, password reset | Passwords hashed; session cookie is httpOnly and secure |
| F2 | Create organisation and invite members | Invite token expires and works once |
| F3 | Role-based access | Every protected route checks role on the server |
| F4 | Upload PDF, Markdown, text | Size and type validated; status shows queued, processing, ready or failed |
| F5 | Ingestion | Text extracted, chunked, embedded in a background job; retries are safe |
| F6 | Public chat page per organisation | Streaming answer with clickable citations |
| F7 | Refuse when unsupported | No relevant source means no invented answer; offer handoff |
| F8 | Handoff inbox | Agent sees history, replies, closes ticket |
| F9 | Metrics dashboard | Requests, latency p50 and p95, tokens, cost, failures, feedback |
| F10 | Evaluation runs | A fixed question set scores retrieval and answers, and compares prompt versions |
| F11 | Billing in test mode | Plan limits enforced; webhooks verified and idempotent |

## 3. Non-functional targets

These are goals to measure, not claims.

- Tenant isolation: zero cross-tenant reads, proven by tests.
- First streamed token under 2 s at p95; non-AI API under 300 ms at p95.
- Accessible: keyboard usable, labelled controls, good contrast.
- Responsive from 360 px width.
- A hard monthly AI spend cap per organisation.

## 4. Tech stack

| Layer | Choice | Reason |
|---|---|---|
| App | Next.js App Router, React, TypeScript strict | One deployable app, matches owner skills |
| UI | Tailwind, shadcn/ui | Fast, accessible |
| Data | PostgreSQL with pgvector | Relational data and vectors in one place |
| ORM | Drizzle | SQL stays visible |
| Auth | Better Auth or Auth.js | Do not write auth from scratch |
| Queue | Redis with BullMQ, separate worker process | Retries and backoff |
| Validation | Zod | One schema for input and types |
| AI | Provider interface for chat and embeddings | Swappable models and fake provider in tests |
| Files | S3-compatible storage | Keeps files out of the database |
| Tests | Vitest, Testcontainers, Playwright | Unit, integration, end to end |
| Ops | Docker Compose, GitHub Actions, pino, Sentry | Repeatable and observable |

Prefer free tiers. Check current limits before choosing hosts.

## 5. Architecture

![Architecture diagram](images/architecture.png)

Use a modular monolith. Each module owns its logic and exposes a service; routes stay thin: authenticate, validate, call service, map errors. Do not add microservices.

Ingestion: upload, store file, create document row, enqueue job, extract text, chunk by headings (about 500 to 800 tokens with overlap), embed in batches, save chunks, mark ready. Re-running replaces chunks in one transaction.

Answering: rate limit, check spend cap, embed question, hybrid search (vector plus Postgres full text) filtered by org_id, apply relevance threshold, build prompt, stream, verify cited chunk IDs exist, log usage.

## 6. Data model

| Table | Key columns |
|---|---|
| organisations | id, name, slug unique, plan, monthly_cap_cents |
| users | id, email unique |
| memberships | org_id, user_id, role; unique pair |
| invites | org_id, email, token_hash, expires_at, used_at |
| documents | id, org_id, title, storage_key, status, checksum |
| chunks | id, org_id, document_id, content, position, embedding, tsv |
| conversations | id, org_id, visitor_id, status |
| messages | id, org_id, conversation_id, author_type, content, citations |
| ai_calls | id, org_id, model, prompt_version, tokens_in, tokens_out, latency_ms, cost, error |
| feedback | message_id, org_id, rating |
| eval_cases, eval_runs, eval_results | org_id, question, expected source, scores |
| billing_events | provider_event_id unique |

Every tenant table has org_id with an index. Enforce isolation twice: a repository layer that requires orgId, and Postgres row-level security using a per-transaction setting and a non-owner database role.

## 7. API contract

| Method and path | Purpose | Access |
|---|---|---|
| POST /api/orgs | Create organisation | Signed in |
| POST /api/orgs/:id/invites | Invite | Owner |
| GET, POST, DELETE /api/documents | Manage documents | Owner, Agent |
| POST /api/public/:slug/chat | Streaming chat | Public, rate limited |
| GET /api/conversations | Inbox | Agent, Owner |
| POST /api/conversations/:id/reply | Human reply | Agent, Owner |
| GET /api/metrics | Dashboard | Owner |
| POST /api/evals/runs | Start evaluation | Owner |
| POST /api/webhooks/billing | Billing events | Signature verified |

Errors use { error: { code, message, requestId } }. Lists use cursor pagination.

## 8. Folder structure

```text
tenantdesk/
  src/
    app/            routes and pages only
    modules/
      auth/ orgs/ documents/ ingestion/ chat/
      tickets/ billing/ metrics/ evals/
        service.ts  repository.ts  schema.ts  *.test.ts
    ai/             provider interface, prompts (versioned), fake provider
    db/             schema, migrations, tenant context
    lib/            env, logger, errors, rate-limit
    components/
    worker/         job processors
  tests/integration/  tests/e2e/
  evals/            datasets
  docs/             PLAN.md, ARCHITECTURE.md, adr/, runbook.md
  .github/workflows/
  docker-compose.yml  .env.example  AGENTS.md  README.md
```

## 9. Coding standards

- TypeScript strict; no any; validate every external input with Zod.
- Validate environment variables at startup.
- Business logic never lives in React components or route handlers.
- Typed application errors; never expose stack traces.
- Every external call has a timeout, bounded retry and clear failure state.
- Small functions, descriptive names, comments explain why.

## 10. Security

- Server-side authorisation on every request; return 404 for another tenant’s resources.
- Treat uploaded documents and chat messages as untrusted. Keep system rules separate from retrieved text; give the chat model no tools.
- Render model output as sanitised Markdown.
- Rate limit login, upload and chat. Protect against CSRF. Set security headers.
- Private storage with short-lived signed URLs.
- Never log passwords, tokens or full customer messages.
- Run dependency and secret scanning in CI.

## 11. Testing and evaluation

- Unit: chunking, permissions, cost calculation, prompt building.
- Integration: real Postgres and Redis; two organisations trying to read each other’s data through every repository and route.
- End to end: sign up, upload, ask, get citation, hand off, reply.
- AI: at least 40 cases, including unanswerable and prompt injection ones. Measure retrieval hit rate, citation correctness and correct refusal rate. CI uses the fake provider; real evaluations run manually.

## 12. Software lifecycle

- One GitHub issue per task, with acceptance criteria.
- Trunk-based: short branch, pull request, CI green, self-review, squash merge.
- Conventional Commits.
- Write an ADR for each significant decision: context, options, choice, consequences.
- CI: install, lint, typecheck, unit, integration, build, end to end.
- Environments: local, preview, production. Migrations are versioned and backward compatible.
- After release: health endpoint, error alerts, backup and tested restore, runbook for failures.

## 13. Build phases

| Phase | Deliverable | Exit criteria |
|---|---|---|
| 0 | Repo, Docker, CI, env, deploy skeleton | Fresh clone runs with one command |
| 1 | Auth, orgs, roles, isolation | Isolation tests pass |
| 2 | Upload and ingestion | Failed jobs recover safely |
| 3 | Cited streaming chat | Refuses unsupported questions; deployed |
| 4 | Handoff inbox | End to end flow passes |
| 5 | Metrics and evaluations | Baseline results recorded |
| 6 | Billing test mode and limits | Duplicate webhooks have no effect |
| 7 | Hardening and portfolio | Checklist below complete |

Phase 3 is the first publishable version.

## 14. Definition of done

- Criteria met, tests pass, no lint or type errors, docs updated, errors and loading and empty states handled.
- Portfolio: live demo with seeded test login, README with diagram and trade-offs, 2 minute video, real measured numbers, known limitations.

## 15. What Aman must provide

GitHub repo, LLM and embedding API keys, hosted Postgres, Redis and storage accounts, billing test keys, and sample documents he is allowed to use. Put keys only in local .env or the host’s secret store, never in chat.
