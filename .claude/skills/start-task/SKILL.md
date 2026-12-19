---
name: start-task
description: Start work on a GitHub issue or task in this repository - create the branch, plan with the planner agent, and confirm the plan. Use when the user says to start, pick up, or work on an issue.
argument-hint: "<issue number or task description>"
---

Start a task following docs/engineering/workflow.md.

1. If `$ARGUMENTS` is an issue number, read it with `gh issue view $ARGUMENTS`. If it is only a description, run the `triage` agent first, show its draft, and create the issue once the user agrees, so every branch has an issue.
2. Check `git status --short --branch`. If there are uncommitted changes, stop and ask what to do with them.
3. `git fetch origin && git switch main && git pull --ff-only`, then create `<feature|bugfix|chore>/<issue>-<short-slug>`.
4. Unless the task is a one-line fix, run the `planner` agent with the issue and use its plan.
5. Show the plan (classification, call path, steps, tests, docs, migration impact, questions). For behavior, data, or production-operation tasks, wait for the user's approval before editing. For docs-only and low-risk tasks, continue.
6. For a bug, run the `test-engineer` agent to write the failing regression test before any fix, and confirm it fails for the reported reason.
