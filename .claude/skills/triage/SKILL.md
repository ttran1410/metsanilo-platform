---
name: triage
description: Turn a request, bug report, or test finding into a GitHub issue for this repository. Use when the user describes something to build or fix, or pastes a bug report, and there is no issue yet.
argument-hint: "<description of the request or problem>"
---

1. Run the `triage` agent with `$ARGUMENTS` (and any pasted logs or screenshots).
2. If it found a duplicate, show the existing issue and what is new; offer to add a comment instead of a new issue.
3. Otherwise show the draft (title, body, labels, task class, open questions).
4. Create it with `gh issue create --title ... --body-file ... --label ...` only after the user agrees. Report the issue link.
5. If the draft depends on an open question, ask the user to decide it, or add it to `docs/roadmap/open-questions.md` in the next docs change.
