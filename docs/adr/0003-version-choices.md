# ADR 3: Hold back TypeScript, ESLint and Drizzle

Status: accepted, 2026-12-30

## Context

The guide asks for current stable releases. Checked on 2026-12-29, the newest ones did not all work together.

## Options

1. **Newest of everything, ignoring version warnings.** The lint rules could fail or miss problems.
2. **Replace Next's lint config** with another tool. Loses rules written for Next.js and React.
3. **Use the newest versions that officially work together.**

## Choice

Option 3.

| Package | Version | Reason |
|---|---|---|
| TypeScript | 6.0.3, not 7 | Next's lint config and `typescript-eslint` support versions below 6.1 |
| ESLint | 9.39.5, not 10 | Two plugins used by Next's lint config stop at version 9 |
| Drizzle ORM | 0.45.4, not 1.0 | Version 1.0 is still a release candidate |

Every dependency is pinned to an exact version.

## Consequences

- npm marks ESLint 9 as deprecated, so this should be revisited soon.
- Drizzle's website already describes version 1.0. Check the installed types before copying an example.
- `drizzle-kit` includes an old esbuild with a moderate advisory about its development server. This project does not use that server, and nothing from `drizzle-kit` is in the production image.
- Each upgrade gets its own pull request.
