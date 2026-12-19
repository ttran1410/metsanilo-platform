---
status: current
area: engineering
code:
  - .agents/skills
last_verified: 2026-12-19
---

# Domain docs

How the engineering skills (`triage`, `tdd`, `diagnosing-bugs`, `code-review`, `domain-modeling`, `grill-with-docs`) read and write this repository's domain documentation. Single context: one shop, one glossary.

## Paths in this repository

The skills were written for a `GLOSSARY.md` at the root and ADRs in `docs/adr/`. Here they live elsewhere; whenever a skill names the left column, use the right one. Never create a root `GLOSSARY.md` or a `docs/adr/` folder (`verify:policy` fails if they appear).

| Skill says | Use in this repo |
|---|---|
| `GLOSSARY.md` | [docs/product/glossary.md](../product/glossary.md) |
| `docs/adr/`, ADR | [docs/decisions/](../decisions/README.md), file `NNNN-slug.md` with the frontmatter and sections in its README |
| `CODING_STANDARDS.md` | The rules and review checklist in [AGENTS.md](../../AGENTS.md), then [docs/engineering/standards.md](../engineering/standards.md) |
| spec | The GitHub issue, then the area's file in [docs/product/](../product/overview.md) |
| `.out-of-scope/` | Not used: record a rejected feature in [docs/roadmap/backlog.md](../roadmap/backlog.md) or close the issue with the reason |

## Before exploring, read these

- `docs/product/glossary.md` for vocabulary, and `docs/product/<area>.md` for current behavior.
- Decisions in `docs/decisions/` that touch the area.
- Open questions in `docs/roadmap/open-questions.md`: never answer one silently.

## Use the glossary's vocabulary

When your output names a domain concept (an issue title, a test name, a hypothesis), use the term as the glossary defines it. A missing term is either invented language (reconsider) or a real gap (add it through `domain-modeling`).

## Flag decision conflicts

If your output contradicts a decision, say so explicitly: _Contradicts ADR-0016, but worth reopening because…_
