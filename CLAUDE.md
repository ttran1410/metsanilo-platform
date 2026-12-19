@AGENTS.md

## Claude Code

- Subagents for every role in the agent team of `docs/engineering/workflow.md` are in `.claude/agents/` (`triage`, `planner`, `test-engineer`, `reviewer`, `security-reviewer`, `docs-keeper`, `release-manager`, `ops-monitor`, `process-coach`); the main session is the implementer.
- Procedures are skills in `.claude/skills/`: `/triage`, `/start-task`, `/finish-task`, `/add-migration`, `/release`, `/health-check`, `/retro`.
- `.claude/settings.json` blocks reading local env files and asks before any production command. Do not try to work around a denied or prompted command.
