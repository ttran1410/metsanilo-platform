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
6. **Review.** When the fast checks pass: one `reviewer` agent with the focus behavior for every change of code (not for docs alone), and a second one, in parallel, with the focus risk when the diff touches a file under Risk files in `.agents/agents/reviewer.md`. Give them the issue and the IDs of the approved examples, not your own conclusions. Turn each finding into a failing test where one can be written; otherwise follow its steps and its line yourself. What is not true after that is no finding. Fix the proven ones, ask the user when a fix changes what was agreed, and let the same reviewer check the fixes once: that is round two. If something is still wrong then, stop and ask the user. Notes and pre-existing problems go to `triage` only when they are worth an issue.
7. **Docs.** `docs-keeper` agent; apply its edits; `npm run verify:policy`.
8. **PR.** Commit as `<type>(<area>): <summary>`, push, `gh pr create` with the template and `Closes #N`. Run `npm run verify:github` and fix what it reports until it is green; when it says stop, stop. Then give the completion report from `AGENTS.md`. Never merge.
