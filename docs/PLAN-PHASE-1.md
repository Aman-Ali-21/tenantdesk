# Phase 1 plan: sign-in, organisations, roles, isolation

Status: approved by Aman on 2026-12-30, including D4 and D5 as recommended. **P1 and P2 are done. P3 is next.**
Covers F1, F2 and F3 of the [build guide](BUILD_GUIDE.md). Versions and library behaviour checked on 2026-12-30.

## 1. Goal

A person can sign up, create an organisation and invite a colleague. Nobody can read or change another organisation's data.

**Exit criterion (guide, section 13):** isolation tests pass.

| # | Check | How it is proven |
|---|---|---|
| B1 | Passwords are hashed; the session cookie is httpOnly, and Secure on an https address | Integration test reading the stored row and the cookie header |
| B2 | A password reset link works once, expires, and signs out every other session | Integration test |
| B3 | An invite link works once, expires, and only works for the invited email | Integration test, including two people using it at the same moment |
| B4 | Every protected route checks membership and role on the server | A table of every route against owner, agent, outsider and signed-out visitor |
| B5 | Two organisations cannot read or change each other's data through any repository or route | Integration tests, using the real app role |
| B6 | Isolation still holds if a query forgets its `org_id` filter | Integration test that runs unfiltered queries |
| B7 | No future tenant table can miss its protection | Test that reads the database catalogue: every table with `org_id` must have row-level security, a policy and an index |
| B8 | Sign up, create organisation, invite and accept work in a browser at 360 px and with a keyboard | Playwright |

## 2. Decisions made by Aman

| # | Question | Decision |
|---|---|---|
| D4 | **Must people confirm their email before signing in?** The guide does not say. | Yes. Otherwise anyone can register with someone else's address. It also lets sign-up give the same answer for new and existing emails, so nobody can probe who has an account. |
| D5 | **How does the API know which organisation a request is about?** The guide puts it in the path for invites only. For documents, conversations and metrics it does not say, and a person can belong to several organisations. | Put it in the path everywhere, for example `/api/orgs/:orgId/documents`. This changes the guide's API paths, but two open tabs can never act on the wrong organisation. |

## 3. Design

### Isolation: two independent layers

1. **Code.** Repositories only accept a tenant transaction, which can only be opened with an organisation ID. Forgetting it is a type error.
2. **Database.** Opening that transaction sets `app.org_id` for the transaction only. Row-level security compares it with every row.

If no organisation is set, queries return nothing. They do not fail open.

Some steps happen before the organisation is known. This design was tried on a temporary Postgres and worked:

| Step | Solution |
|---|---|
| List my organisations | Set `app.user_id`. A read-only policy shows a person's own memberships |
| Open an invite link | One narrow database function turns a token hash into an organisation ID, and returns nothing else. Everything after that runs under normal isolation |
| Create an organisation | The ID is generated first, then set for the transaction |

This replaces the "few narrow functions" idea in the Phase 0 plan with one function and one policy type. Looking up a public chat page by slug follows in Phase 3.

### Sign-in: Better Auth 1.7.32

It handles identity and sessions only. Organisations, memberships and invites are our own tables, as in the guide.

| Setting | Default | We use | Why |
|---|---|---|---|
| Reset and verification tokens | Stored as plain text | Hashed | A leaked database must not give access to accounts |
| Sessions after a password reset | Stay signed in | All signed out | The old password may be stolen |
| Database transactions | Off | On | A failure must not leave half a sign-up |
| Rate limiting | Per IP address, in memory | In Redis | Must hold across restarts and several web processes |
| Client IP address | Read from a header that clients can fake | Only trusted when the host's proxy sets it | Otherwise the limit is easy to avoid |

Because an IP limit alone can be avoided, sign-in and password reset also get a limit per email address.

Password hashing stays on the library's `scrypt`. Sessions stay in Postgres without a cookie cache, so signing someone out takes effect at once.

### Roles

| | Owner | Agent | Outsider | Signed out |
|---|---|---|---|---|
| See the organisation and members | Yes | Yes | 404 | 401 |
| Invite, cancel invites, remove members | Yes | 403 | 404 | 401 |

Outsiders get 404, so they cannot learn that an organisation exists. The last owner cannot be removed.

### Email

An email interface with two implementations: SMTP, and an in-memory fake for tests. Locally, emails go to Mailpit, a small inbox at a local address in Docker Compose. A real provider is only needed when deploying.

The worker sends emails, so a slow mail server cannot delay a request or reveal whether an account exists. These jobs contain a secret link, so they are deleted from Redis as soon as they finish or finally fail, and are never logged. Redis can still hold them in its history file for a while, see [Architecture](ARCHITECTURE.md).

### Requests

- Changes sent to our own routes must come from our own site, checked by `Origin`. Better Auth does this for its routes.
- Security headers, including a content security policy, are added now, before there are many pages.
- Pages check the session on the server. A redirect in Next's `proxy.ts` is only a convenience, never the protection.

## 4. Database

| Table | Key columns | Notes |
|---|---|---|
| `users`, `sessions`, `accounts`, `verifications` | As Better Auth requires | Not tenant data, so no `org_id`. `users` came with P1; the others come with P3 |
| `organisations` | `id`, `name`, `slug` unique, `plan`, `monthly_cap_cents` | As in the guide. The cap starts at 0, which blocks AI spending until Phase 3 sets a default |
| `memberships` | `org_id`, `user_id`, `role` | Unique pair; role is `owner` or `agent` |
| `invites` | `org_id`, `email`, `role`, `token_hash`, `expires_at`, `used_at`, `created_by` | `role` and `created_by` are additions: without a role, an invite cannot say what the person becomes |

Tables that belong together, such as a document and its chunks in Phase 2, will reference each other by `org_id` and ID together. Foreign keys ignore row-level security, so a plain ID could point at another organisation's row.

## 5. API

| Method and path | Access |
|---|---|
| `GET, POST /api/auth/*` | Better Auth |
| `GET, POST /api/orgs` | Signed in |
| `GET /api/orgs/:orgId/members` | Owner, Agent |
| `DELETE /api/orgs/:orgId/members/:userId` | Owner |
| `GET, POST /api/orgs/:orgId/invites` | Owner |
| `DELETE /api/orgs/:orgId/invites/:inviteId` | Owner |
| `POST /api/invites/accept` | Signed in, with the invited email |

## 6. Tasks

One branch and pull request each, with tests first.

| Task | Delivers | Checks |
|---|---|---|
| **P1 Tenant context** | Tables, policies, invite lookup function, tenant transaction | B5 to B7 for repositories |
| **P2 Email** | Interface, SMTP, fake, worker job, Mailpit in Compose | Secret links never logged or left in Redis |
| **P3 Sign-in** | Better Auth setup, rate limits, session helper | B1, B2 |
| **P4 Organisations and roles** | Create and list, role checks, origin check, member routes | B4 |
| **P5 Invites** | Create, cancel, accept | B3 |
| **P6 Pages** | Sign up, sign in, reset, create organisation, members, accept invite | B8; loading, empty and error states |
| **P7 Close the phase** | Security headers, B4 and B5 across every route, docs, ADRs | All checks; design explained, then three interview questions |

P3 needs P1 and P2. P4 needs P3. P5 needs P4. P6 needs P5.

New dependencies: `better-auth` and its Drizzle adapter (sign-in), `nodemailer` (SMTP), and the shadcn/ui components the pages use.

**Not in Phase 1:** social sign-in, two-factor sign-in, changing a member's role, deleting an account or organisation, and billing settings.

## 7. Risks

| Risk | Response |
|---|---|
| Better Auth's own tables have no row-level security | Only the auth module and one user repository may query them; a lint rule blocks other imports |
| A tenant setting leaks to the next request through a pooled connection | It is set per transaction only, and a test reuses one connection to prove it |
| A strict content security policy breaks Next.js scripts | Follow the guide shipped with the installed version, and test in a browser |
| Behaviour differs from the documentation | The docs and code of the exact version disagreed once already, on when cookies are Secure. Tests check the real result |

## 8. Approval

Approved on 2026-12-30.
