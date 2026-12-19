---
status: current
area: engineering
code:
  - .github/workflows/verify.yml
  - .github/pull_request_template.md
  - .githooks/pre-push
  - .claude/agents
  - .claude/skills
  - scripts/verify-local.mjs
last_verified: 2026-12-19
---

# Development workflow

How every change moves from an issue to production, for people and AI agents alike. [AGENTS.md](../../AGENTS.md) holds the rules; this file holds the process.

```text
Issue → Branch → Plan → Implement → Verify → Self-review + docs → PR → CI → Squash merge → Release
         (start-task)                         (finish-task)                         (release.md)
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

## Task classes

Classify the task before starting. The class sets the minimum checks.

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
6. **Self-review and docs.** Review `git diff origin/main...` for scope, security, shop scoping, migration safety, localization, accessibility, error contracts, and stray files. Update every doc whose `code:` paths you changed (see below).
7. **PR.** Push, open the PR with the template, title in Conventional Commits form. CI (`verify`) must pass; a reviewer (human or the `reviewer` agent) checks it.
8. **Merge** with squash once CI is green and review comments are resolved.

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

The team covers the whole development cycle, from a request to production and back into better rules. The same roles work in any AI tool. In Claude Code they are subagents in `.claude/agents/` and procedures in `.claude/skills/`; in other tools, give the agent the role description below with the task.

A role is its own agent only when it needs different permissions, an independent view, or different context. A procedure any role can follow is a skill (for example `/add-migration`).

| # | Phase | Role | Trigger | Does | Never does | Output |
|---|---|---|---|---|---|---|
| 1 | Intake | Triage analyst (`triage`, `/triage`) | A request, bug report, E2E failure, or ops alert with no issue | Finds duplicates, confirms against code, classifies, links open questions | Edit files; create issues without the owner's yes | Issue draft or the duplicate's number |
| 2 | Plan | Planner (`planner`, `/start-task`) | Every task beyond a one-line fix | Steps 1–3: reads issue, docs, and code; maps the call path | Edit files | Plan with files, tests, docs, risks, open questions |
| 3 | Test | Test engineer (`test-engineer`) | Bug fix (first), behavior change, E2E run | Writes the failing regression test, contract and edge-case tests; runs manual E2E locally | Edit `src/`, `scripts/`, `drizzle/`; weaken tests | Tests and run-log entries |
| 4 | Build | Implementer (main session) | Approved plan | Steps 4–7 | Production commands; merging | Branch, commits, PR with completion report |
| 5 | Review | Reviewer (`reviewer`) | Every PR | Correctness, AGENTS.md rules, migrations, tests, docs, UI, scope | Edit files | Findings ranked by severity with file:line |
| 6 | Review | Security reviewer (`security-reviewer`) | PR touches auth, admin API, permissions, proxy, schema, exports or reports, customer data, audit, uploads, or env | Authorization, shop isolation, audit actor, input/output, personal data, secrets | Edit files; read `.env*` | Findings with exploit scenario and fix |
| 7 | Document | Docs keeper (`docs-keeper`) | Every PR that changes behavior, schema, config, or process | Updates docs/ for a diff; checks frontmatter and links | Change code | Doc edits in the same branch |
| 8 | Release | Release manager (`release-manager`, `/release`) | Owner wants to release `main` | Live vs release commit, pending migrations, PR list, exact commands from [release](release.md) | Run deploy, promote, rollback, migrate, or token commands | Release plan for the owner to execute |
| 9 | Operate | Ops monitor (`ops-monitor`, `/health-check`) | After every release; weekly | Production health, release drift, CI on main, token expiry | Use production credentials; run `vercel` or `turso` | OK/WARN/FAIL table and incident drafts |
| 10 | Learn | Process coach (`process-coach`, `/retro`) | After a release or incident; every few weeks | Finds repeated problems in PRs, CI, and bugs | Edit files without approval | Up to five proposals, strongest fix first (test or check before prose) |

The loop:

```text
request / bug / E2E failure / ops alert
  → Triage → issue
  → Planner → [owner approves plan: Behavior and above]
  → Test engineer (failing test first for bugs) → Implementer
  → Reviewer + Security reviewer (when triggered) → Implementer fixes
  → Docs keeper → PR → CI → [owner merges]
  → Release manager → [owner releases]
  → Ops monitor → problems go back to Triage
  → Process coach → changes to tests, checks, agents, skills, and AGENTS.md
```

Findings outside the task's scope (pre-existing bugs from reviews, E2E failures, ops FAILs) always go to Triage as new issues, never into the current PR.

## Human gates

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
