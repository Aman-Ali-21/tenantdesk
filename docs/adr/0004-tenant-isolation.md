# ADR 4: Isolate tenants with a transaction setting and row-level security

Status: accepted, 2026-12-30

## Context

All organisations share the same tables. One forgotten filter could show a company another company's data. The guide asks for two independent layers.

## Options

1. **A database or schema per organisation.** Strong separation, but every migration runs once per customer, and it suits few large customers better than many small ones.
2. **Shared tables, filtered in code only.** Simple, but a single mistake is a leak.
3. **Shared tables, filtered in code and again by Postgres.**

## Choice

Option 3. `withTenant` opens a transaction and sets `app.org_id` for that transaction only. Repository functions accept only the context it creates, and filter by organisation. Policies then compare every row with the setting.

## Consequences

- With no organisation set, queries return nothing. A mistake hides data instead of exposing it.
- All tenant data access happens inside a transaction. Keep slow work, such as calls to an AI provider, outside it.
- `withTenant` does not check who is asking. The caller must verify membership first.
- Listing a person's organisations uses a second, read-only policy based on `app.user_id`.
- Opening an invite uses the single function that bypasses the policies. It returns an organisation ID and nothing else.
- Foreign keys ignore row-level security. Related tenant tables must reference each other by `org_id` and ID together.
- A test reads the database catalogue and fails if a table with `org_id` lacks a policy or index, or if any other table is unprotected without being listed.
