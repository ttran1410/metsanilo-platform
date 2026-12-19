---
name: develop
description: Take a task in this repository from an issue or description to an open pull request - explore, ask, design, build test-first, review, update docs, open the PR. Use when the user says to start, pick up, work on, fix, or build something.
argument-hint: "<issue number or task description>"
---

# Develop

Run the phases in order. Keep one task-list item per phase. Only this main session edits files; every agent is a read-only worker. Launch agents of the same phase in one message so they run in parallel, give each a distinct focus, and **read the key files they return yourself** before deciding anything.

Task: $ARGUMENTS

## 1. Intake

- Issue number: read it with `gh issue view`.
- Description only: run the `triage` agent, show its draft (or the duplicate it found), and create the issue once the user agrees. Every branch has an issue.
- Check `git status --short --branch`; stop if there are uncommitted changes. Then `git fetch origin && git switch main && git pull --ff-only` and create `<feature|bugfix|chore>/<issue>-<slug>`.
- Classify the task (docs only, low risk, behavior, data, production) with the table in `docs/engineering/workflow.md`.

**Small path:** docs-only and low-risk one-file fixes skip to phase 5 (still test-first for bugs), then phase 6 with the `correctness` and `rules` reviewers only.

## 2. Explore

Launch 2-3 `explorer` agents with different focuses, for example: the call path of the area being changed; a similar existing feature to copy; the tests, UI patterns, and docs for the area. Read every key file they return. Summarize how the area works in a few lines.

## 3. Clarify (do not skip)

List every open point: edge cases, error handling, permissions, fi/en text, data and migration effects, scope boundaries, and anything that depends on product policy or `docs/roadmap/open-questions.md`. Ask them all in one organized list and **wait for answers**. If the user says "your call", give your recommendation and get an explicit yes. Never choose product policy silently.

## 4. Design

Launch 2-3 `architect` agents with focuses `minimal`, `clean`, and `pragmatic` (one is enough when exploration shows a single obvious approach). Compare them in a short table (files touched, migration impact, risk, effort), give your recommendation and why, and **ask the user to choose**. For behavior, data, and production tasks, **do not start phase 5 without explicit approval.**

## 5. Build test-first

- Bug: write the regression test first, run `npx vitest run tests/<file>.test.ts`, and confirm it fails for the reported reason.
- Behavior: write tests for each acceptance criterion and error path; admin routes get the contract cases (unauthenticated, missing permission, malformed input, conflict).
- Schema change: follow `/add-migration`.
- Implement the chosen design in the owning layer, then run the verification for the task class: `npm run verify:quick`, `npm run verify`, or `npm run verify:release -- origin/main`. Fix failures at the cause; never weaken a test.

## 6. Review

Launch `reviewer` agents in parallel, one per focus: `correctness`, `rules`, `tests`, `simplicity`, and `security` when the diff (`git diff --name-only origin/main...HEAD`) touches authentication, `src/app/api/admin`, `src/lib/permissions.ts`, `src/proxy.ts`, the schema or migrations, exports or reports, customer data, audit writes, uploads, or environment handling. Merge their findings (they report only confidence ≥ 80), drop duplicates, and **ask the user** which to fix now, later, or not at all. Fix the chosen ones and re-run verification. Pre-existing problems go to `triage` as new issues, never into this PR.

## 7. Docs

Run the `docs-keeper` agent, apply its edits, and run `npm run verify:policy`.

## 8. Pull request

Commit in the PR-title format `<type>(<area>): <summary>`, `git push -u origin HEAD`, and open the PR with `gh pr create` using the filled `.github/pull_request_template.md` and `Closes #<issue>`. Report the link and the completion report from `AGENTS.md`. Never merge.
