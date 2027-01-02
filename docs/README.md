---
status: current
area: docs
code:
  - scripts/verify-repository-policy.ts
last_verified: 2027-01-02
---

# Documentation

Code and tests are the source of truth. These docs explain what the code does, how to work on it, and what is decided or still open. Agent rules live in [AGENTS.md](../AGENTS.md).

## Layout

| Folder | Holds | Status |
|---|---|---|
| [product/](product/overview.md) | What the system does today, one file per business area | current |
| [architecture/](architecture/system.md) | Runtime structure, data flow, external services | current |
| [engineering/](engineering/workflow.md) | How to work: workflow, standards, testing, migrations, release, operations | current |
| [testing/](testing/README.md) | How to test: functional, integration and end-to-end, by hand and automated | current |
| [design/simple-seasons/](design/simple-seasons/README.md) | How staff plan seasons and harvests, as built: rules, pictures, prototype, and where the admin differs from it | current |
| [design/pickers/](design/pickers/README.md) | The picker team: plan, pictures and prototype. The list in the admin is built ([pickers](product/pickers.md)); the rest is not | future |
| [design/](design/current.md) | The UI and design system as implemented | current |
| [design/admin-redesign/](design/admin-redesign/README.md) | The admin design: rules in force, and a record of its screens and API changes | current or historical |
| [design/storefront/](design/storefront/README.md) | The agreed new storefront: one folder per look, rules, how to go back | future |
| [design/paused-shop/](design/paused-shop/README.md) | What customers see while the web shop is paused: decisions, words, pictures and prototype | current |
| [design/inbox-chat-waiting-list/](design/inbox-chat-waiting-list/README.md) | The approved plan, prototype and pictures of the waiting list, website chat and inbox | future |
| [design/private-order-link/](design/private-order-link/README.md) | One private link per order, from the reservation to the review: plan, pictures and prototype. Built; the comparison with the prototype is left (#1215) | future |
| [design/cookie-popup/](design/cookie-popup/README.md) | The approved cookie popup and the statistics of visitors who agree: plan, pictures and prototype | future |
| [decisions/](decisions/README.md) | Lasting choices and why (ADRs) | current or historical |
| [roadmap/](roadmap/backlog.md) | Features not built, open questions, future plans | future |
| [release-notes/](release-notes/) | Notes the owner must read before the next release; deleted once released | current |

## Find the right doc

| Question | Doc |
|---|---|
| Which features exist, and what does a change in one do to another? | [product/features.md](product/features.md) |
| How do orders, statuses, payments, refunds work? | [product/orders.md](product/orders.md) |
| How is capacity and availability calculated? | [product/availability.md](product/availability.md) |
| Who can do what? | [product/access-control.md](product/access-control.md) |
| What does a word mean? | [product/glossary.md](product/glossary.md) |
| How do I start, verify, and hand in a change? | [engineering/workflow.md](engineering/workflow.md) |
| How do I change the schema? | [engineering/database-migrations.md](engineering/database-migrations.md) |
| How do I release to production? | [engineering/release.md](engineering/release.md) |
| How do I set up and update the test site for trying a look? | [engineering/test-site.md](engineering/test-site.md) |
| Which env var does what? | [engineering/environment.md](engineering/environment.md) |
| Backups, token rotation, retention runs? | [engineering/operations.md](engineering/operations.md) |
| How do I test a module, a link between modules, or a whole flow? | [testing/README.md](testing/README.md) |
| Which users and data do I need for a test? | [engineering/e2e-test-data.md](engineering/e2e-test-data.md) |
| How do I run and record an end-to-end test? | [engineering/e2e-manual-test-plan.md](engineering/e2e-manual-test-plan.md), [engineering/e2e-test-data.md](engineering/e2e-test-data.md) |
| How should an admin screen look and behave? | [design/admin-redesign/README.md](design/admin-redesign/README.md) |
| How should a redesigned shop page look, and how do we go back? | [design/storefront/README.md](design/storefront/README.md) |
| Is feature X planned? | [roadmap/backlog.md](roadmap/backlog.md) |
| Which docs describe file X? | `grep -rl "src/path/to/file.ts" docs` |

## Writing docs

- **Frontmatter is required** on every file in `docs/`:

  ```yaml
  ---
  status: current        # current | future | historical
  area: orders           # product area, or engineering, design, decisions, roadmap, docs
  code:                  # paths this doc describes; each must exist
    - src/domain/orders.ts
  last_verified: 2026-12-19
  ---
  ```

  `npm run verify:policy` (part of `verify:quick` and CI) fails on missing or invalid frontmatter, a `code:` path that does not exist, and broken relative links. It also fails on admin code that reads responses with `response.ok ? response.json() : null` (see [standards](engineering/standards.md)), and on an admin folder or shop page that is not on the [feature page](product/features.md).
- **Describe the code as it is.** Short sections, tables, testable rules ("Money is integer cents"), file paths in backticks. No history or issue narratives; Git keeps those.
- **Update in the same PR** as the code change, and bump `last_verified`.
- **One home per fact.** Link instead of repeating. If two docs say the same thing, delete one copy.
- **Future work** goes to [roadmap/backlog.md](roadmap/backlog.md); unresolved choices to [roadmap/open-questions.md](roadmap/open-questions.md); settled choices to a new decision in [decisions/](decisions/README.md).
- **No private sources.** Personal notes and drafts stay outside the repository and are never cited as authority.
