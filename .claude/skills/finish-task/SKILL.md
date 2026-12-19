---
name: finish-task
description: Finish a task in this repository - verify, review, update docs, and open the pull request. Use when implementation is done and the user wants a PR.
---

Finish the current branch following docs/engineering/workflow.md steps 5–7.

1. Run the verification for the task class: `npm run verify:quick` (low risk), `npm run verify` (behavior), `npm run verify:release -- origin/main` (schema, migrations, operator scripts). Fix failures at the cause.
2. Run the `docs-keeper` agent, then `npm run verify:policy`.
3. Run the `reviewer` agent. Fix blockers and should-fix items, or explain why not.
4. Commit with a message in the PR-title format, push with `git push -u origin HEAD`.
5. Open the PR: `gh pr create --title "<type>(<area>): <summary>" --body-file <filled .github/pull_request_template.md>` with `Closes #<issue>`.
6. Report the PR link and the completion report. Do not merge.
