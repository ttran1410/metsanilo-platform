# Metsänilo: agent instructions

Single-shop commerce for seasonal berries in Satakunta, Finland: a Finnish/English storefront where customers reserve berries for pickup or delivery, and an admin portal for orders, capacity, catalog, customers, reviews, and reports. Next.js 16 App Router, React 19, TypeScript, Drizzle on Turso/libSQL, Better Auth, Vercel (+ Blob), Vitest.

This file is the canonical instruction set for every AI tool (Claude Code loads it through `CLAUDE.md`, Gemini through `.gemini/settings.json`, Codex natively). Directories with extra rules have their own `AGENTS.md`, listed under [Directory rules](#directory-rules). Markdown is advice to the model; CI, tests, and runtime authorization are the real enforcement, so never rely on these words alone where a test can check.

## Sources of truth

Code and tests are the truth. When a doc disagrees with code, follow the code and fix the doc in your change. If code looks wrong, report it; do not silently "fix" product behavior.

| Need | Read |
|---|---|
| Every feature, and what a change in one does to another | [docs/product/features.md](docs/product/features.md) |
| What the product does, per area | [docs/product/](docs/product/overview.md) |
| How the code is structured | [docs/architecture/system.md](docs/architecture/system.md) |
| How to work: git flow, task classes, agent roles, completion report | [docs/engineering/workflow.md](docs/engineering/workflow.md) |
| Coding, API, and error standards | [docs/engineering/standards.md](docs/engineering/standards.md), [naming](docs/engineering/naming-conventions.md) |
| Tests and verification | [docs/engineering/testing.md](docs/engineering/testing.md); test cases, plans and data: [docs/testing/](docs/testing/README.md) |
| Schema changes | [docs/engineering/database-migrations.md](docs/engineering/database-migrations.md) |
| Production release | [docs/engineering/release.md](docs/engineering/release.md) |
| Environment variables | [docs/engineering/environment.md](docs/engineering/environment.md) |
| UI and design system | [docs/design/current.md](docs/design/current.md) |
| Admin design: rules and pictures. Read before building or changing any admin screen | [docs/design/admin-redesign/](docs/design/admin-redesign/README.md) |
| Storefront looks (target): one folder per look, rules, way back. Read before building any redesigned shop page | [docs/design/storefront/](docs/design/storefront/README.md) |
| Waiting list, website chat and inbox (planned): read before building any issue of #1192 | [docs/design/inbox-chat-waiting-list/](docs/design/inbox-chat-waiting-list/README.md) |
| The private order link and asking for reviews (#1214): plan and pictures. Read before building it | [docs/design/private-order-link/](docs/design/private-order-link/README.md) |
| The cookie popup and visitor statistics (planned, #1455): read before building any of its issues | [docs/design/cookie-popup/](docs/design/cookie-popup/README.md) |
| Decisions already made | [docs/decisions/](docs/decisions/README.md) |
| Not built yet; unresolved questions | [docs/roadmap/backlog.md](docs/roadmap/backlog.md), [open questions](docs/roadmap/open-questions.md) |

Every doc's frontmatter lists the `code:` paths it describes; `grep -rl "src/domain/orders.ts" docs` finds the docs for a file. Index: [docs/README.md](docs/README.md). Personal notes and drafts stay outside the repository and are never an authority.

## Repository map

| Path | Owns |
|---|---|
| `src/app/[locale]`, `src/app/fi`, `src/app/en` | Storefront pages (explicit `fi`/`en` routing) |
| `src/app/[locale]/_looks/<look>`, `_shop` | How the shop looks: one private folder per look; the data and logic that all looks share ([rules](docs/design/storefront/rules.md#building-a-look)) |
| `src/app/admin/<area>` | Admin pages, one folder per area; shared UI in `src/app/admin/ui` |
| `src/app/api/{public,admin,auth,health}` | Route handlers: parse, authorize, call domain, serialize |
| `src/domain` | Business rules, transactions, read models |
| `src/db/schema.ts`, `drizzle/` | Schema and applied migrations |
| `src/lib` | Cross-cutting helpers: env, permissions, auth, i18n, formatting, media storage |
| `src/proxy.ts` | Locale headers and an early session gate (not authorization) |
| `scripts/` | Operator scripts (migrate, status, preflight, seed, verify) |
| `tests/` | Vitest suites |
| `e2e/` | API and browser tests of the finished shop (Playwright), with their own packages ([how to run](e2e/README.md)) |
| `.agents/` | Shared AI workflows (`skills/`) and role briefs (`agents/`) for every tool |
| `.claude/`, `.gemini/` | Tool-only settings, plus symlinks into `.agents/` for Claude Code |

Dependencies point one way: `src/app` → `src/domain` + `src/lib` → `src/db`. No business rules in pages, route handlers, or client components; no React in `src/domain`.

## Commands

```bash
npm ci                                   # install
npm run dev                              # http://localhost:3000/fi and /admin
npx vitest run tests/<file>.test.ts      # one test file
npm run verify:changed                   # types, lint and related tests of your changes, under a minute
npm run verify:quick                     # typecheck + lint + policy + tests
npm run verify                           # + production build and end-to-end tests, about 3 minutes. Once, before the PR
npm run verify:release -- origin/main    # + migration rules and full chain on a throwaway DB
npm run verify:github                    # push, wait for GitHub, print only its errors. Work is finished when it is green
npm run examples                         # what the owner approved, printed from the tests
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

## Directory rules

Before changing files in one of these directories, read its rules. Not every tool loads them by itself (Codex reads only the files between the repository root and the directory it was started in), so read them explicitly.

| Directory | Rules |
|---|---|
| `src/domain` | [src/domain/AGENTS.md](src/domain/AGENTS.md) |
| `src/db`, `drizzle/` | [src/db/AGENTS.md](src/db/AGENTS.md) |
| `src/app/api` | [src/app/api/AGENTS.md](src/app/api/AGENTS.md) |
| `scripts` | [scripts/AGENTS.md](scripts/AGENTS.md) |

The `CLAUDE.md` files next to them contain only `@AGENTS.md`: Claude Code reads `CLAUDE.md`, not `AGENTS.md`, so they import the same rules. Never put rules in a `CLAUDE.md`.

## Working on an issue

Every tool follows the same phases. The full steps are in [.agents/skills/develop/SKILL.md](.agents/skills/develop/SKILL.md); in Claude Code, run `/develop <issue>`.

| Phase | What happens | Role (brief in `.agents/agents/`) | Owner gate |
|---|---|---|---|
| 1. Intake | Read the issue, or draft one; create the branch `<feature\|bugfix\|chore>/<issue>-<slug>` from an up-to-date `main`; classify the task | `triage` | Agree the issue |
| 2. Explore | Trace the call path, a similar feature, and the tests; read the key files | `explorer` ×2-3 | — |
| 3. Clarify | Ask every open question in one list and wait | — | Answer questions |
| 4. Design | Compare minimal, clean, and pragmatic approaches; recommend one | `architect` ×2-3 | Choose and approve (behavior, data, production tasks) |
| 5. Build | Failing test first for bugs; implement in the owning layer; run the verification for the task class | main agent | — |
| 6. Review | Behavior for every change of code; risk too when it touches a [risk file](.agents/agents/reviewer.md#risk). A finding needs proof | `reviewer` ×1-2 | Decide when a fix changes what was agreed, or after two rounds |
| 7. Docs | Update every doc whose `code:` paths changed | `docs-keeper` | — |
| 8. PR | Title `<type>(<area>): <summary>`, template filled, `Closes #N`; `npm run verify:github` until it is green; never merge | main agent | Merge |

Other workflows: production release ([.agents/skills/release/SKILL.md](.agents/skills/release/SKILL.md), roles `release-manager` then `ops-monitor`), schema changes ([.agents/skills/add-migration/SKILL.md](.agents/skills/add-migration/SKILL.md)), and retrospectives ([.agents/skills/retro/SKILL.md](.agents/skills/retro/SKILL.md), role `process-coach`).

**Where shared AI files live.** Anything every tool can use is in `.agents/`: workflows in `.agents/skills/<name>/SKILL.md` (the open Agent Skills format; Codex reads this folder natively) and role briefs in `.agents/agents/<role>.md`. A tool-specific folder holds only what works in that tool alone: `.claude/settings.json` (Claude Code permissions), `.gemini/settings.json` (makes Gemini read `AGENTS.md`), and the symlinks in `.claude/skills/` and `.claude/agents/`, because Claude Code looks only there. Add or edit files in `.agents/`, never through the symlinks.

**How to run a role in any tool.** Each role brief is a Markdown file with frontmatter (`name`, `description`) and instructions. Only the main agent edits files; every role is read-only.

- Tool with subagents (Claude Code loads the briefs through `.claude/agents/`; Gemini CLI and Codex can run a subagent with the brief as its instructions): start one subagent per role, several in parallel when the phase says ×2-3, each with a different focus, and read the key files they return yourself.
- Tool without subagents: do the role yourself, in order, without editing files during that role, and write its output in the format the brief asks for before moving on.

State assumptions; if product policy is unclear or instructions conflict, stop and ask. Never weaken a test to pass. A test whose title starts with an ID such as `[ORD-01]` is an [approved example](docs/testing/README.md#approved-examples): only the owner changes it. Squash merge only, by the owner.

## Cross-tool execution

Shared role briefs in `.agents/agents/` and skills in `.agents/skills/` remain the source of truth. Codex adapters in `.codex/agents/` load these briefs. Claude symlinks and Gemini configuration keep using the shared files.

Use native skill invocation when available. Otherwise read `.agents/skills/<name>/SKILL.md` and follow it, resolving supporting files relative to its directory. Interpret platform-specific tool names through equivalent capabilities and preserve owner gates.

When agent slots are limited, batch roles and cover every requested focus. Without delegation, perform roles sequentially. Claude model and tool frontmatter applies to Claude. Other tools inherit the session model unless explicitly configured.

Codex custom agents inherit the parent sandbox. Read-only instructions do not create a separate sandbox. Only the main session edits files.

Validate adapters and invocation policies with `npx vitest run tests/agent-team-config.test.ts`.

## Agent skills

Shared skills live in `.agents/skills/` (installed with `npx skills`, pinned in `skills-lock.json`; restore with `npx skills install --frozen-lockfile -a claude-code`, update only through a PR). Repository settings for them are in `docs/agents/` (GitHub issues, triage labels, and [domain paths](docs/agents/domain.md): the glossary is `docs/product/glossary.md`, decisions are `docs/decisions/`, never a root `GLOSSARY.md` or `docs/adr/`).

| Phase | Skills |
|---|---|
| Intake | `triage` |
| Clarify | `grilling`, `domain-modeling` (both through `grill-with-docs`) |
| Design | `codebase-design` |
| Build | `tdd`, `diagnosing-bugs`, `vercel-react-best-practices`, `vercel-composition-patterns`, `playwright-cli` (local E2E) |
| Review, only when the owner asks for more | `code-review` |
| Docs and instructions | `writing-for-agents`, `domain-modeling` |
| Release | `wizard` (owner-only steps) |
| Learn | `retro` |
| Setup (once) | `setup-matt-pocock-skills` (already applied: `docs/agents/`) |

Repository rules win over any skill. In particular:

- Never apply `server-cache-lru` or any cross-request cache to per-user or per-shop data, never move audit writes into `after()`, and authorize before loading a resource (a 403 before a 404).
- `playwright-cli` runs against `npm run dev` on `file:local.db` or a throwaway `file:` database only ([e2e test data](docs/engineering/e2e-test-data.md)); never attach to the owner's real browser (`attach --extension`, `--cdp`), save auth state into the repository, or post screenshots of admin or customer pages.
- `wizard` scripts never read `.env*` files; the owner runs them.
- `triage` comments, labels, and closes issues only with the owner's yes.

## Completion report

Finish every task with: what changed and why; the call path touched; exact commands run and results; what was not verified; migration/release impact; docs updated; assumptions and open questions. The PR template has the same sections.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
