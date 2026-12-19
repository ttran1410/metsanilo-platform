@AGENTS.md

## Claude Code

- Subagents for the roles in `docs/engineering/workflow.md` are in `.claude/agents/` (`planner`, `reviewer`, `docs-keeper`, `release-manager`).
- Procedures are skills in `.claude/skills/`: `/start-task`, `/finish-task`, `/add-migration`, `/release`.
- `.claude/settings.json` blocks reading local env files and asks before any production command. Do not try to work around a denied or prompted command.
