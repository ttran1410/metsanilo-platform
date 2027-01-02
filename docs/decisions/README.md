---
status: current
area: decisions
code:
  - AGENTS.md
last_verified: 2027-01-02
---

# Decisions

A decision records **why** the system works a certain way when there was a real alternative, so nobody "fixes" an intentional choice or reopens a settled debate. **What** the system does lives in [docs/product/](../product/overview.md); a decision never restates those rules. When code and a decision disagree, the code describes current behavior: record the gap in the decision and in [open questions](../roadmap/open-questions.md).

## When to write one

- Write a decision for a choice between real alternatives that future work must respect, an accepted risk, or a policy with legal or business weight.
- Do not write one for a plain rule ("money is integer cents", "only the 10 L package takes a quantity"). Put it in the product doc for its area.

## How to add or change a decision

- Use the next free number; numbers are never reused, so gaps are decisions that were removed (see Git history). Keep the frontmatter, then the sections Status, Context, Decision, Consequences, and Code evidence.
- Replaced by a different choice: add a new decision and set the old one to `status: historical` with a "Superseded by ADR-NNNN" line.
- Turned out to be only a rule: move anything missing into the product doc and delete the decision.

## Index

| # | Title | Status | Area |
|---|---|---|---|
| [0002](0002-manual-production-approval-and-ephemeral-credentials.md) | Manual production approval and ephemeral credentials | accepted | release |
| [0003](0003-mfa-not-current-release-gate.md) | MFA is not a gate for the current release | accepted | access |
| [0004](0004-better-auth-canonical-credential-storage.md) | Better Auth is the only credential and session store | accepted | access |
| [0005](0005-atomic-availability-plan-batches.md) | Multi-product availability plan batches are atomic | accepted | availability |
| [0006](0006-manual-time-based-automation.md) | Time-based automation runs manually until a scheduler is chosen | accepted | operations |
| [0013](0013-availability-calendar-views-vs-storefront-window.md) | Admin calendar periods vs storefront window from today | accepted | availability |
| [0014](0014-anonymous-review-publication.md) | Anonymous review publication | accepted | reviews |
| [0016](0016-deletion-and-anonymisation-conditions.md) | Prefer archiving or anonymising over permanent deletion | accepted (partly; order rule is open: Q2) | data-lifecycle |
| [0017](0017-per-product-vs-aggregate-sold-out.md) | Per-product vs aggregate sold-out | accepted | availability |
| [0018](0018-customer-retention-and-contact-confirmation.md) | Customer retention and contact confirmation | accepted | customers |
| [0019](0019-order-snapshot-pii-retention.md) | Order snapshot PII is kept until legal periods are known | accepted (redaction is future work) | customers |
| [0020](0020-shop-settings-field-level-concurrency.md) | Shop settings use per-field compare-and-set, not a row version | accepted | settings |
| [0021](0021-shared-season-ordering-policy.md) | Pause sales across channels and preserve harvest assignments | accepted (implementation gaps #757 and #760) | orders |
| [0022](0022-refunded-orders-in-totals.md) | Refunded orders keep their litres and lose their money | accepted | reports |
| [0023](0023-payments-on-the-day-recorded.md) | Payments count on the day the money is taken | accepted | reports |
| [0024](0024-waiting-list-and-inbox-linked-by-person.md) | The waiting list and the inbox are separate and linked by the person | accepted (not built) | customers |
| [0025](0025-storage-times-for-messages-and-waiting-list.md) | Storage times for messages and places in line | accepted (partly built; legal check open: Q5) | customers |
| [0026](0026-staff-try-a-look-with-a-cookie.md) | Staff try a look with a cookie of their own | accepted | settings |
| [0027](0027-count-visits-as-daily-totals.md) | Visits are counted as daily totals, without cookies | accepted | reports |
| [0028](0028-private-links.md) | Private links instead of accounts | accepted | orders |
| [0029](0029-behavior-tests-in-this-repository.md) | Behavior tests live in this repository | accepted | operations |
| [0030](0030-statistics-only-after-a-yes.md) | Visits of one person are saved only after a yes | accepted (not built) | reports |
