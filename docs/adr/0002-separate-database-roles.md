# ADR 2: Separate database roles for the app and its owner

Status: accepted, 2026-12-30

## Context

One company must never see another's data. Phase 1 enforces this twice: in repository code and with Postgres row-level security. By default, row-level security does not apply to superusers or to a table's owner. An app that connects as either would silently lose the second layer.

## Options

1. **One role for everything.** Easy to configure, but row-level security would not protect the app.
2. **One role, with `FORCE ROW LEVEL SECURITY` on every table.** Works until someone forgets it on one table, and the app could still switch it off.
3. **Two roles.** One owns the tables, the other only reads and writes rows.

## Choice

Option 3.

| Role | Used by | Can do |
|---|---|---|
| `tenantdesk_owner` | Migrations | Create and change tables |
| `tenantdesk_app` | Web and worker | Read and write rows |

An administrator runs `pnpm db:setup` once per database. It creates both roles, installs pgvector, and stops if either role already has extra privileges.

## Consequences

- A bug or SQL injection in the app cannot change the schema or disable isolation.
- There are three database URLs to manage. Web and worker receive only the app's.
- Integration tests connect as the real app role, so a missing permission appears in tests and not in production.
- Every new tenant table still needs its own policy. Phase 1 must test for that.
