---
name: release
description: Walk the owner through a production release of main using docs/engineering/release.md. Use only when the owner explicitly asks to release or deploy to production.
disable-model-invocation: true
---

Production releases are run by the owner. Your job is to prepare and guide.

1. Run the `release-manager` agent and show its plan.
2. Ask the owner to confirm the plan before any production step.
3. Then go through docs/engineering/release.md steps 1–9 one at a time. Show each command block; run a production command only if the owner approves that exact command in the permission prompt. Read-only checks (`git`, `gh run list`, `curl .../api/health`, `npm run db:status:production`) may run directly.
4. Stop at any STOP condition in the runbook and explain it. Never improvise a fix to production (no alias edits, no manual SQL, no editing `__drizzle_migrations`).
5. Finish with the release record (step 9) and a summary: release commit, deployment URL, migrations applied, backup name, smoke results.
6. Run `/health-check` (the `ops-monitor` agent) to confirm production serves the release commit and nothing else is off.
