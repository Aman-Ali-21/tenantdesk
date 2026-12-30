# Instructions for coding agents

Read `docs/BUILD_GUIDE.md` (the source of truth), `docs/ARCHITECTURE.md` and the current phase plan in `docs/` before changing code.

## Workflow

- Work on one approved task at a time. Do not start the next phase until the current one's acceptance criteria pass.
- For each task: restate it, list the files, write tests, implement, run every check below, then summarise.
- Stop and ask when a requirement is unclear or conflicts with another.
- After each phase, explain the design decisions and ask Aman three interview-style questions.

## Checks

```
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

## Rules

- TypeScript strict. No `any`, no `@ts-ignore`, no disabled tests.
- Validate every external input with Zod.
- Keep business logic out of React components and route handlers. Routes authenticate, validate, call a service and map errors.
- Every tenant query requires an `orgId`.
- Never commit or log secrets, tokens or full customer messages.
- Check the docs for the installed version before using an API. Pin exact versions, and say why when adding a dependency.
- Keep TypeScript below 6.1 and ESLint on 9 until Next's lint config supports newer versions.
- Use Conventional Commits.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
