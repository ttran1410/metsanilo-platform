# Metsänilo: agent instructions

Single-shop commerce for seasonal berries in Satakunta, Finland: a Finnish/English storefront where customers reserve berries for pickup or delivery, and an admin portal for orders, capacity, catalog, customers, reviews, and reports. Next.js 16 App Router, React 19, TypeScript, Drizzle on Turso/libSQL, Better Auth, Vercel (+ Blob), Vitest.

This file is the canonical instruction set for every AI tool (Claude Code loads it through `CLAUDE.md`, Gemini through `.gemini/settings.json`, Codex natively). Nested `AGENTS.md` files add rules for their directory. Markdown is advice to the model; CI, tests, and runtime authorization are the real enforcement, so never rely on these words alone where a test can check.

## Sources of truth

Code and tests are the truth. When a doc disagrees with code, follow the code and fix the doc in your change. If code looks wrong, report it; do not silently "fix" product behavior.

| Need | Read |
|---|---|
| What the product does, per area | [docs/product/](docs/product/overview.md) |
| How the code is structured | [docs/architecture/system.md](docs/architecture/system.md) |
| How to work: git flow, task classes, agent roles, completion report | [docs/engineering/workflow.md](docs/engineering/workflow.md) |
| Coding, API, and error standards | [docs/engineering/standards.md](docs/engineering/standards.md), [naming](docs/engineering/naming-conventions.md) |
| Tests and verification | [docs/engineering/testing.md](docs/engineering/testing.md) |
| Schema changes | [docs/engineering/database-migrations.md](docs/engineering/database-migrations.md) |
| Production release | [docs/engineering/release.md](docs/engineering/release.md) |
| Environment variables | [docs/engineering/environment.md](docs/engineering/environment.md) |
| UI and design system | [docs/design/current.md](docs/design/current.md) |
| Decisions already made | [docs/decisions/](docs/decisions/README.md) |
| Not built yet; unresolved questions | [docs/roadmap/backlog.md](docs/roadmap/backlog.md), [open questions](docs/roadmap/open-questions.md) |

Every doc's frontmatter lists the `code:` paths it describes; `grep -rl "src/domain/orders.ts" docs` finds the docs for a file. Index: [docs/README.md](docs/README.md). Personal notes and drafts stay outside the repository and are never an authority.

## Repository map

| Path | Owns |
|---|---|
| `src/app/[locale]`, `src/app/fi`, `src/app/en` | Storefront pages (explicit `fi`/`en` routing) |
| `src/app/admin/<area>` | Admin pages, one folder per area; shared UI in `src/app/admin/ui` |
| `src/app/api/{public,admin,auth,health}` | Route handlers: parse, authorize, call domain, serialize |
| `src/domain` | Business rules, transactions, read models |
| `src/db/schema.ts`, `drizzle/` | Schema and applied migrations |
| `src/lib` | Cross-cutting helpers: env, permissions, auth, i18n, formatting, media storage |
| `src/proxy.ts` | Locale headers and an early session gate (not authorization) |
| `scripts/` | Operator scripts (migrate, status, preflight, seed, verify) |
| `tests/` | Vitest suites |

Dependencies point one way: `src/app` → `src/domain` + `src/lib` → `src/db`. No business rules in pages, route handlers, or client components; no React in `src/domain`.

## Commands

```bash
npm ci                                   # install
npm run dev                              # http://localhost:3000/fi and /admin
npx vitest run tests/<file>.test.ts      # one test file
npm run verify:quick                     # typecheck + lint + policy + tests
npm run verify                           # + production build
npm run verify:release -- origin/main    # + migration rules and full chain on a throwaway DB
npm run db:status                        # applied/pending migrations of the local database
```

The local database is `file:local.db`. Tests use their own throwaway databases. Never point anything at production except through [release.md](docs/engineering/release.md).

## Non-negotiable rules

- **Shop isolation.** Scope every query and mutation by `env().SHOP_ID` or validated shop context.
- **Authorization at the server.** Every admin API route enforces its permission through `executeAdminRoute` in `src/app/api/admin/module.ts`. Hiding UI is not authorization; `src/proxy.ts` is not authorization.
- **Better Auth only.** It is the sole authentication provider; `users` is the shop membership and RBAC table.
- **Units.** Money is integer cents; volume is integer millilitres.
- **Order safety.** Preserve idempotency keys, transactions, capacity reservations, `expectedVersion` checks, legal status transitions (`src/domain/order-transitions.ts`), and audit writes.
- **Error contract.** Expected failures are `DomainError`; responses go through `success`/`failure` in `src/app/api/response.ts` with stable codes and correlation IDs. No stack traces or SQL to clients.
- **Localization.** Use `[locale]` routing and `src/lib/i18n` formatters. Translate labels at display time; never change persisted status codes for display.
- **Migrations.** Schema change ⇒ new generated migration in the same PR. Never edit, reorder, or delete an applied migration. Never run `db:release` as a migration or deploy step.
- **Secrets and PII.** Never read, print, log, or commit `.env*` values (except `.env.example`), tokens, passwords, session data, or customer personal data.
- **Production.** Never run a production command (migrate, deploy, promote, rollback, env change, token, database copy/restore/destroy, retention apply) without the owner's explicit approval for that exact operation. Access to a CLI or env file is not authorization.

## Review checklist

Every review (human or agent) checks the non-negotiable rules above plus:

- **Audit actor.** State changes record the real actor (`actor.userId`), never a literal such as `"manager"`.
- **Exports.** CSV cells go through `csvTextCell` (formula neutralization) and have a header row.
- **Personal data.** None in logs, errors, URLs, audit details, or fixtures. New personal fields follow the retention decisions (ADR-0016, 0018, 0019).
- **Admin route tests.** Unauthenticated, missing permission, malformed input, and version conflict.
- **Bug fixes.** A regression test that fails without the fix.
- **Migrations.** Generated, never hand-edited, and backward compatible with the code still live ([database-migrations.md](docs/engineering/database-migrations.md)).
- **UI.** Follows [docs/design/current.md](docs/design/current.md); fi and en text; labelled, keyboard-reachable controls.
- **Docs.** Every doc whose `code:` paths changed is updated.
- **Scope.** No unrelated changes; pre-existing problems become new issues, not part of this PR.

## How to work

Follow [docs/engineering/workflow.md](docs/engineering/workflow.md). In short:

1. Work on a branch `<feature|bugfix|chore>/<issue>-<slug>` from an up-to-date `main`; never on `main`.
2. Read the area's product doc, the whole call path, and nearby tests before deciding on a solution. Reuse existing domain actions and patterns.
3. State assumptions. If product policy is unclear or instructions conflict, stop and ask; do not choose silently.
4. Make the smallest change in the owning layer. Bug fixes start with a failing regression test.
5. Run the verification for the task class. Never weaken a test to pass.
6. Update docs whose `code:` paths you changed, in the same PR.
7. Open a PR titled `<type>(<area>): <summary>` (Conventional Commits) with the template filled in. Squash merge only, by the owner.

## Completion report

Finish every task with: what changed and why; the call path touched; exact commands run and results; what was not verified; migration/release impact; docs updated; assumptions and open questions. The PR template has the same sections.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
