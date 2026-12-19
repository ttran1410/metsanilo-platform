---
name: finish-task
description: Finish a task in this repository - verify, review, update docs, and open the pull request. Use when implementation is done and the user wants a PR.
---

Finish the current branch following docs/engineering/workflow.md steps 5–7 and the agent team.

1. Run the `test-engineer` agent to cover the acceptance criteria and error paths the implementation added (behavior and data tasks).
2. Run the verification for the task class: `npm run verify:quick` (low risk), `npm run verify` (behavior), `npm run verify:release -- origin/main` (schema, migrations, operator scripts). Fix failures at the cause.
3. Run the `docs-keeper` agent, then `npm run verify:policy`.
4. Run the `reviewer` agent. In parallel, run the `security-reviewer` agent when the diff touches authentication, `src/app/api/admin`, `src/lib/permissions.ts`, `src/proxy.ts`, the schema or migrations, exports or reports, customer data, audit writes, uploads, or environment handling (`git diff --name-only origin/main...HEAD`). Fix blockers and should-fix items, or explain why not. Pre-existing problems they report go to the `triage` agent, not into this PR.
5. Commit with a message in the PR-title format, push with `git push -u origin HEAD`.
6. Open the PR: `gh pr create --title "<type>(<area>): <summary>" --body-file <filled .github/pull_request_template.md>` with `Closes #<issue>`.
7. Report the PR link and the completion report. Do not merge.
