# ADR 5: Use Better Auth for identity, and our own tables for organisations

Status: accepted, 2026-12-30

## Context

The app needs sign-up, email confirmation, sessions and password reset. Mistakes here expose accounts. It also needs organisations and roles, which must work with the isolation in [ADR 4](0004-tenant-isolation.md).

## Options

1. **Write everything ourselves.** Full control, but many well-known traps to avoid alone.
2. **A hosted identity service.** Little code, but a monthly cost, and personal data at another company.
3. **Better Auth, including its organisation plugin.** One library, but its tables and queries know nothing about our row-level security.
4. **Better Auth for identity only.**

## Choice

Option 4. The library owns `users`, `sessions`, `accounts` and `verifications`. Organisations, memberships and invites stay in our own tables.

## Consequences

- Several defaults are changed: reset tokens are stored hashed, a reset ends every session, and database transactions are on.
- Limits count in Redis per IP address and per email address. If Redis is down, sign-in is refused rather than left unlimited.
- The limit per email address lets someone block sign-in to a known account for up to 15 minutes. Existing sessions keep working. Unlimited password guessing would be worse.
- `CLIENT_IP_HEADER` must name a header that the host's proxy always overwrites. Otherwise visitors can fake their IP address.
- Email links open a page that acts after a click, with the token after a `#`. Browsers do not send that part to servers, so it stays out of access logs, and email scanners cannot use up the link.
- A confirmation link can be opened more than once within its hour. It only confirms the address and does not sign anyone in.
- The sign-in tables have no row-level security. A lint rule keeps them inside the auth module.
