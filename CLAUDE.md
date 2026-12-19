@AGENTS.md

## Claude Code

- Agent briefs live in `.agents/agents/` and skills in `.agents/skills/`; `.claude/agents/` and `.claude/skills/` only hold symlinks to them so Claude Code can find them. Edit the files in `.agents/`. Agents are read-only workers (`triage`, `explorer`, `architect`, `reviewer`, `docs-keeper`, `release-manager`, `ops-monitor`, `process-coach`); the main session is the only one that edits files. See the agent team in `docs/engineering/workflow.md`.
- Workflows are skills: `/develop` (issue to PR), `/release`, `/retro`, and the `/add-migration` procedure.
- `.claude/settings.json` blocks reading local env files and asks before any production command. Do not try to work around a denied or prompted command.
