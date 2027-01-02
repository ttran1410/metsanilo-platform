---
status: current
area: engineering
code:
  - .github/workflows/verify.yml
  - .github/pull_request_template.md
  - .githooks/pre-push
  - .codex/agents
  - .agents/agents
  - .agents/skills
  - scripts/verify-local.mjs
  - scripts/check-changed.ts
  - scripts/verify-github.ts
  - .claude/settings.json
  - .codex/hooks.json
  - .gemini/settings.json
last_verified: 2027-01-02
---

# Development workflow

How every change moves from an issue to production, for people and AI agents alike. [AGENTS.md](../../AGENTS.md) holds the rules; this file holds the process.

```text
Issue → Branch → Explore → Clarify → Design → Build test-first → Review → Docs → PR → CI → Squash merge → Release
└──────────────────────────────── /develop ────────────────────────────────┘                    (/release)
```

## Git flow

Trunk-based: `main` is always releasable, every change goes through a short-lived branch and a pull request.

| Item | Rule |
|---|---|
| Branch name | `<type>/<issue>-<short-slug>`, type `feature`, `bugfix`, or `chore`. Example: `bugfix/583-verify-main-push`. No person, tool, or vendor prefixes |
| Scope | One concern per branch. Separate renames/moves from behavior changes |
| Commits on the branch | Free form; they are squashed |
| PR title | [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<area>): <imperative summary>`. Types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `chore`, `ci`. Areas: `orders`, `availability`, `catalog`, `customers`, `reviews`, `access`, `reports`, `settings`, `storefront`, `db`, `release`, `docs`. Add `!` for a breaking API or schema contract |
| PR body | Fill `.github/pull_request_template.md`. Link issues with `Closes #N` |
| Merge | Squash merge only. The PR title becomes the commit on `main` and the release notes line |
| After merge | The branch is deleted. Nothing is deployed until someone runs the [release](release.md) |

Never commit to `main` directly, never force-push `main`, never rewrite shared history.

GitHub enforces this with the ruleset [main: verify must pass](https://github.com/ttran1410/metsanilo-platform/rules/31035514) (#1388): changes only through a pull request, `verify` must be green, no force push, no deletion, for the owner too. No approval is required, because GitHub does not let the owner approve their own pull request. Never skip the workflow Verify with a path filter: GitHub would then wait for `verify` forever.

**In an emergency** (GitHub Actions is down, or `verify` is broken and the fix cannot wait) only the owner lifts the rule, or approves this exact command. Turn it back on right after the merge:

```bash
gh api -X PUT repos/ttran1410/metsanilo-platform/rulesets/31035514 -f enforcement=disabled
gh api -X PUT repos/ttran1410/metsanilo-platform/rulesets/31035514 -f enforcement=active
```

## Task classes

Classify the task before starting. The class sets the minimum checks. Run them once: GitHub repeats everything, and `npm run verify:github` brings its errors back. Work is finished when that is green.

| Class | Examples | Minimum verification |
|---|---|---|
| Docs only | Fix a stale doc | Links and frontmatter (`npm run verify:policy`), facts checked against code |
| Low risk | Copy, isolated styling | `npm run verify:quick` |
| Behavior | Validation, lifecycle, authorization, URL or API change | Regression/behavior tests + `npm run verify` |
| Data | Schema, migration, backfill, retention, seed | [Database migrations](database-migrations.md) + `npm run verify:release -- origin/main` |
| Production operation | Release, rollback, token rotation, restore | Owner approval + [release](release.md) or [operations](operations.md) |

## Steps

1. **Start.** Read the issue. `git switch main && git pull --ff-only && git switch -c <branch>`. If the request is ambiguous or needs a product decision, write the concrete interpretation and the open decision, and ask before coding.
2. **Understand.** Read the nearest `AGENTS.md`, the matching file in [docs/product](../product/), the code on the whole call path (UI → route → parser → domain → database → response), and the nearby tests. Search for an existing pattern before adding anything new.
3. **Plan** (anything beyond a one-line fix). Write: current behavior or root cause, files to change, tests to add, docs to update, migration/release impact, assumptions. Behavior changes start with a failing test.
4. **Implement** the smallest coherent change in the owning layer.
5. **Verify** with the class's minimum check. If a check fails, find the cause; never weaken a test or assertion to get green.
6. **Self-review and docs.** Review `git diff --merge-base origin/main` for scope, security, shop scoping, migration safety, localization, accessibility, error contracts, and stray files. Update every doc whose `code:` paths you changed (see below).
7. **PR.** Push, open the PR with the template, title in Conventional Commits form. `npm run verify:github` must be green. After three red runs in a row it asks the AI to stop and tell the owner why. A reviewer (the owner, or `reviewer` agents) checks it against the review checklist in `AGENTS.md`.
8. **Merge** with squash once CI is green and review comments are resolved.

## Fast checks when the AI stops

`scripts/check-changed.ts` runs when an AI tool says it is finished (#1393): types, ESLint on the changed files, and the Vitest tests related to them. Failures go back to the AI. By hand: `npm run verify:changed`.

- **Changed** means: the file's difference from `main` is not the same as when the session started or the checks last passed. So a question, a commit of checked work and a merge of `main` run nothing. `next-env.d.ts` and files without code do not count.
- **Time limit.** Tests that failed before and the closest ones run first, for at most 45 seconds, with fewer workers on a busy computer. What is left runs on GitHub, and the owner sees how many files ran. Types and lint get 90 seconds; when that is not enough, the owner sees it and the next change is checked together with this one.
- **No loop.** After three failures in one answer, or when nothing changed since the last failure, the AI must stop and say what is still red.
- **Other worktrees.** When a session moves to another worktree, the checks start there after its first answer, because earlier changes may be someone else's.
- **Safe.** The checks get no database or storage settings from the shell, and Vite does not read `.env*` files.

| Tool | Where | Good to know |
|---|---|---|
| Claude Code | `.claude/settings.json` (`Stop`) | Works at once |
| Codex | `.codex/hooks.json` (`Stop`) | The owner must trust the hook once with `/hooks`. In a linked worktree Codex can use the file of the main checkout |
| Gemini CLI | `.gemini/settings.json` (`AfterAgent`) | It warns about a new project hook |
| Others, such as Antigravity | No hook | Run `npm run verify:changed`, as `/develop` says |

It does not replace the verification of the task class.

## Keeping docs true

Docs are part of the change, not a follow-up.

- Every file in `docs/` has frontmatter: `status` (`current`, `future`, `historical`), `area`, `code` (paths it describes), `last_verified`. `npm run verify:policy` fails on missing frontmatter, a `code:` path that does not exist, or a broken link.
- When your diff changes behavior under a doc's `code:` paths, update that doc and its `last_verified` date in the same PR.
- New feature built: move its item from [roadmap/backlog.md](../roadmap/backlog.md) into the right `docs/product/` file.
- New lasting decision (a choice between real alternatives that future work must respect): add `docs/decisions/NNNN-title.md` and a row in its index.
- Decision you cannot make: add it to [roadmap/open-questions.md](../roadmap/open-questions.md) and ask the owner.
- When a doc and the code disagree, the code is the truth: fix the doc, or report the code bug as an issue.
- Personal notes never enter Git; anything worth keeping becomes a tracked doc.

## Agent team

Built on the pattern of Anthropic's `feature-dev` plugin, adapted to this repository:

- **One orchestrator per workflow.** A skill runs the phases and talks to the owner: `/develop` (issue to PR) and `/release` (production) are ours; `/retro` (improve the process) is installed. `/add-migration` is a procedure used inside `/develop`.
- **Popular skills over our own.** Method comes from installed, pinned skills (Matt Pocock's engineering skills, Vercel's React rules, Microsoft's Playwright CLI); see Agent skills in `AGENTS.md`. We write a skill only for what no public skill knows: our release runbook and migration rules.
- **Agents are read-only workers.** Only the main session edits files, so changes have one author and one place to review. Agents return findings and the 5-10 key files to read; the main session reads those files itself instead of trusting a summary.
- **Same agent, several focuses, in parallel.** Two or three explorers look at different angles, two or three architects propose minimal, clean, and pragmatic designs, and a risky change gets a second reviewer. Separate contexts catch more than one large agent.
- **Rules live in one place.** Agents read `AGENTS.md` (non-negotiable rules and review checklist); their own files hold only the role, the method, and the output format.
- **Few reviewers, and proof.** One fresh reviewer for behavior, and one for risk when a risk file changed (the list is in `.agents/agents/reviewer.md`). A finding says the exact steps and the line, so the main session can make it a failing test; anything else is a note and does not stop the work. Two instead of four or five since #1394: on five old changes they found as many known mistakes as the old main reviewer. Both missed about half, so tests and approved examples stay the main guard.
- **Fixed owner gates** (see Human gates): answer clarifying questions, choose the design, approve building, decide when a review fix changes what was agreed, merge, release.
- **Workers on a cheaper model.** Explorers, architects, reviewers, triage, docs keeper, and ops monitor run on Sonnet; the release manager and process coach use the session's model.

| Phase | Agent (`.agents/agents/`) | Launched by | Focuses | Output |
|---|---|---|---|---|
| Intake | `triage` | `/develop` phase 1, or on request | — | Issue draft or existing duplicate |
| Explore | `explorer` ×2-3 | `/develop` phase 2 | call path, similar feature, tests/UI/docs | Call path, patterns, constraints, key files |
| Design | `architect` ×2-3 | `/develop` phase 4 | minimal, clean, pragmatic | Files, tests, migration impact, build sequence |
| Build | main session | `/develop` phase 5 | — | Tests first, then code; verification |
| Review | `reviewer` ×1-2 | `/develop` phase 6 | behavior; risk (when a risk file changed) | Proven findings, at most five notes |
| Document | `docs-keeper` | `/develop` phase 7 | — | Exact doc edits for the main session |
| Release | `release-manager` | `/release` | — | Release plan; the owner runs production commands |
| Operate | `ops-monitor` | `/release` end, weekly, or on request | — | OK/WARN/FAIL table, incident drafts |
| Learn | `process-coach` | `/retro` | — | Up to five proposals, test or check before prose |

Findings outside the task's scope (pre-existing bugs, E2E failures, ops FAILs) go to `triage` as new issues, never into the current PR. Codex, Gemini, and other tools learn the phases, roles, and how to run a role without subagents from "Working on an issue" in [AGENTS.md](../../AGENTS.md); the role briefs and skill steps are plain Markdown any tool can read.

## Human gates

Inside `/develop`, the owner answers the clarifying questions (phase 3), chooses the design and approves building for behavior, data, and production tasks (phase 4), and decides in the review when a fix changes what was agreed or after two rounds (phase 6).

Agents stop and ask the owner before:

- any production command (migrate, deploy, promote, rollback, env change, token create/rotate, restore, database copy or destroy, retention apply);
- merging a PR;
- choosing product policy that docs and code do not settle;
- deleting data, history, or anything outside the task;
- resolving a conflict between instructions.

In Claude Code, `.claude/settings.json` turns these commands into permission prompts. In other tools, the rule above is the only guard, so follow it literally.

## Completion report

Every finished task ends with this report (it is also the PR body):

- **What and why:** behavior change and root cause.
- **Call path:** modules touched, from entry point to database.
- **Verification:** exact commands run and their result; what was not verified and why.
- **Migration/release:** none, additive, or expand/contract; anything the release operator must do.
- **Docs:** files updated, or "none needed" with the reason.
- **Assumptions and open questions.**

Codex adapters in `.codex/agents/` load shared briefs and inherit the session model. Claude retains its role model settings. Follow cross-tool invocation and batching rules in `AGENTS.md`. Validate adapters with `npx vitest run tests/agent-team-config.test.ts`.
