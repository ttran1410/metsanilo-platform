---
name: health-check
description: Check production health, release drift, CI on main, and token expiry for this repository. Use after a release, weekly, or when the user asks whether production is OK.
---

1. Run the `ops-monitor` agent.
2. Show its table (check, result, evidence) and the overall result.
3. For each FAIL, show the drafted issue and create it with `gh issue create` only after the user agrees.
4. If main has unreleased changes, offer `/release` (the user runs it; it never runs production commands on its own).
