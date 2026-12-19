---
name: retro
description: Run a retrospective over recent PRs, CI failures, bugs, and incidents in this repository and propose process improvements. Use after a release, after an incident, or when the user asks how the workflow is going.
argument-hint: "[since date or tag; default: last prod-* tag]"
---

1. Run the `process-coach` agent for the period in `$ARGUMENTS` (default: since the latest `prod-*` tag).
2. Show its findings and up to five proposals, each with the fix level (test or check, runtime guard, agent or skill step, written rule).
3. Ask which proposals to apply. Apply the approved ones on a `chore/<issue>-<slug>` branch with `/start-task`, one PR per coherent change.
