---
status: current
area: decisions
code:
  - AGENTS.md
last_verified: 2026-12-19
---

# Decisions

This folder records durable product and architecture decisions that anyone can read from a clean clone. When code and a decision disagree, the code describes current behavior. Record the gap in the decision and in `docs/roadmap/open-questions.md`; do not quietly rewrite history.

## How to add or change a decision

- Use the next free number. Keep the frontmatter, then the sections Status, Context, Decision, Consequences, and Code evidence.
- To replace a decision, add a new one and set the old one's `status: historical` with a "Superseded by ADR-NNNN" line. Do not delete it.
- The private `requirements/` folder is not an authority (ADR-0001). Port a rule only after checking it against code and tests.

## Index

| # | Title | Status | Area |
|---|---|---|---|
| [0001](0001-tracked-engineering-authority.md) | Keep private requirements separate; track maintainer context | accepted | governance |
| [0002](0002-manual-production-approval-and-ephemeral-credentials.md) | Manual production approval and ephemeral credentials | accepted | release |
| [0003](0003-mfa-not-current-release-gate.md) | MFA is not a gate for the current release | accepted | access |
| [0004](0004-better-auth-canonical-credential-storage.md) | Better Auth is the only credential and session store | accepted | access |
| [0005](0005-atomic-availability-plan-batches.md) | Multi-product availability plan batches are atomic | accepted | availability |
| [0006](0006-manual-time-based-automation.md) | Time-based automation runs manually until a scheduler is chosen | accepted | operations |
| [0007](0007-single-shop-roles-and-permission-grants.md) | One shop, four roles, per-user permission grants | accepted (partly; Basic-auth part superseded) | access |
| [0008](0008-integer-ml-capacity-and-immutable-past-dates.md) | Capacity is stored in integer ml; past dates cannot be edited | accepted | availability |
| [0009](0009-package-quantity-rules.md) | Only the 10 L package accepts a quantity above 1 (1–100) | accepted | orders |
| [0010](0010-order-lifecycle-and-capacity-release.md) | Order lifecycle and when capacity is released | accepted | orders |
| [0011](0011-order-payments-notes-and-manual-delivery-fee.md) | Payments, refunds, notes, and a manual delivery fee | accepted | orders |
| [0012](0012-external-and-historical-orders.md) | External and historical order records | accepted (partly; outbox superseded by 0006) | orders |
| [0013](0013-availability-calendar-views-vs-storefront-window.md) | Admin calendar periods vs storefront window from today | accepted | availability |
| [0014](0014-anonymous-review-publication.md) | Anonymous review publication | accepted | reviews |
| [0015](0015-reporting-v1-scope.md) | Reporting v1 scope and semantics | accepted (date basis is open: Q1) | reporting |
| [0016](0016-deletion-and-anonymisation-conditions.md) | Prefer archiving or anonymising over permanent deletion | accepted (partly; order rule is open: Q2) | data-lifecycle |
| [0017](0017-per-product-vs-aggregate-sold-out.md) | Per-product vs aggregate sold-out | accepted | availability |
| [0018](0018-customer-retention-and-contact-confirmation.md) | Customer retention and contact confirmation | accepted | customers |
| [0019](0019-order-snapshot-pii-retention.md) | Order snapshot PII is kept until legal periods are known | accepted (redaction is future work) | customers |

## Superseded private decisions (not ported)

These came from the private `requirements/decisions/` folder. They were superseded and are not ported. Anything in them that is still wanted is in `docs/roadmap/backlog.md`.

| Private # | Title | Status | Replaced by |
|---|---|---|---|
| 0001 | Pre-implementation baseline resolutions | superseded, not ported | 0007, backlog |
| 0002 | Manager approval and product availability | superseded, not ported | 0007, 0008 |
| 0003 | Owner authority and sold-out override | superseded, not ported | 0007, 0008 |
| 0004 | Google driving-distance delivery pricing | superseded, not ported (future) | backlog: delivery pricing |
| 0006 | Incremental deployable release plan | superseded, not ported | git history, release notes |
