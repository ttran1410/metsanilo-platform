---
name: develop
description: Take a task in this repository from an issue or description to an open pull request. Use when the user says to start, pick up, work on, fix, or build something.
argument-hint: "<issue number or task description>"
---

# Develop

A thin orchestrator over the installed skills and the agents in `.agents/agents/`. Keep one task-list item per phase. Only this main session edits files. Launch agents of the same phase in one message with distinct focuses, and read the key files they return yourself.

Task: $ARGUMENTS

1. **Intake.** Issue number: `gh issue view`. Description only: run the `triage` agent, show its draft, create the issue once the user agrees. Then branch `<feature|bugfix|chore>/<issue>-<slug>` from an up-to-date `main` (stop on uncommitted changes) and classify the task with `docs/engineering/workflow.md`. Docs-only and one-file low-risk fixes skip to step 5.
2. **Explore.** 2-3 `explorer` agents: the area's call path, a similar feature, the tests and docs.
3. **Clarify.** Run the `grilling` skill until every open point is settled, with `domain-modeling` when terms or decisions change (paths in `docs/agents/domain.md`). Wait for answers; never choose product policy.
4. **Design.** 2-3 `architect` agents (minimal, clean, pragmatic); compare in a table, recommend one, and get the user's choice. Behavior, data, and production tasks need explicit approval before step 5.
5. **Build.** Bugs: `diagnosing-bugs` until a test goes red for the reported reason. Everything: `tdd` at the agreed seams; schema changes through `/add-migration`; UI through `vercel-react-best-practices`. When you stop, a hook checks the types, lint and related tests of what you changed and sends failures back; a tool without that hook runs `npm run verify:changed` itself before it says it is finished. Then, once, the verification for the task class (`verify:quick`, `verify`, or `verify:release -- origin/main`): each includes the one before it.
6. **Review.** `reviewer` agents in parallel, one per focus: correctness, rules, tests, simplicity, plus security when the diff touches auth, `src/app/api/admin`, permissions, `src/proxy.ts`, schema or migrations, exports, customer data, audit, uploads, or env handling. Ask the user which findings to fix; pre-existing problems go to `triage` as new issues.
7. **Docs.** `docs-keeper` agent; apply its edits; `npm run verify:policy`.
8. **PR.** Commit as `<type>(<area>): <summary>`, push, `gh pr create` with the template and `Closes #N`. Run `npm run verify:github` and fix what it reports until it is green; when it says stop, stop. Then give the completion report from `AGENTS.md`. Never merge.
