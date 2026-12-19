---
status: future
area: roadmap
code:
  - src/lib/permissions.ts
last_verified: 2026-12-19
---

# Feature backlog (not built)

## How to use this file

- Every item below is **not in the code** as of `last_verified`. Planned dates are intentionally not given.
- When a feature ships, delete its line here and describe it in `docs/product/` (and add a decision in `docs/decisions/` if it sets a durable rule).
- "Placeholder permissions" are codes in `COMING_SOON_PERMISSIONS` (`src/lib/permissions.ts`). They show in the Users UI, but nothing checks them yet.
- "Source" points to a tracked decision (ADR-NNNN), a GitHub issue, or "private req." for an item first recorded in the old private requirements notes, which are archived outside the repository. This file is the only tracked record of those items.
- Open business or legal questions that block an item are in [`open-questions.md`](open-questions.md) (Q-numbers).

## Storefront

- **Contact form with an admin message queue.** Blockers: consent, spam control, routing, retention. Source: private req. 0016 register.
- **"Become a Picker" page and application workflow.** Blockers: picker identity, privacy, ownership. Source: private req. 0016 register.
- **Fixed-page CMS (fi/en drafts, preview, publish, revision restore).** Today, content is edited in Settings. Placeholder permissions: `cms.read`, `cms.edit`, `cms.publish`, `cms.preview`. Source: private req. 0005/0016.
- **Customer accounts, online payment, promotions, markets.** Blockers: payment provider, consumer terms (Q6). Source: private req. 0001/0005.
- **Analytics and cookie consent.** None exists today. Blockers: hosting region, subprocessors (Q9). Source: private req. 02.

## Orders and fulfilment

- **Pickup time overrides by weekday or date, and active dates for each location.** Today there is one `shops.pickup_time`. Placeholder permissions: `pickup.read`, `pickup.write`. Source: private req. 02.
- **Google driving-distance delivery pricing.** 5 km by shortest driving route, a free-delivery litre threshold, and a local fee. When anything is unclear, fall back to "Delivery to be agreed". Blockers: Google billing, EEA terms, processor agreement, credential approval; business values (Q11). Placeholder permissions: `delivery.read`, `delivery.write`. Source: private req. 0004; ADR-0011 is current behavior.
- **Postal zones and route optimisation.** Source: private req. 0001/0005.
- **Staff picking entries and picker earnings.** Picker records, litre or kg, buy rate, approval and payment. Blockers: Q13. Placeholder permissions: `picking.read`, `picking.write`, `pickers.read`, `pickers.manage`. Source: private req. 0005/0016.
- **Restrict order hard-delete to test or draft orders.** Needs a test/draft classification. Source: ADR-0016, Q2.
- **Shared seasons across products.** Source: [`shared-seasons.md`](shared-seasons.md), GitHub epic #476 (issues #476–#489).

## Availability

- **Availability override.** Placeholder permission: `availability.override`. Source: private req. 09.
- **Kilogram capacity units.** Today, capacity and orders are litres only (ADR-0008). Source: private req. 0005.
- **Append-only capacity history**, so reports can show the plan as it was at any time. Source: ADR-0015.

## Catalog and media

- **Catalog preview.** Placeholder permission: `catalog.preview`. Source: private req. 09.
- **Media delete and a primary-image action.** Placeholder permissions: `media.delete`, `media.primary_image`. Source: private req. 09.
- **Sanitise SVG uploads.** `src/app/api/admin/media/route.ts` accepts `image/svg+xml` without sanitising it. Source: security review.
- **Video media and a free-form theme editor.** Source: private req. 0016 register.

## Reviews

- **Edit a review's display text.** Placeholder permission: `reviews.edit_display`. Source: ADR-0014.
- **Publication confirmation step.** Placeholder permissions: `reviews.confirm_publication`, `reviews.write`. Source: ADR-0014.

## Reporting and finance

- **Expenses, suppliers, external purchases, quality rates.** Blockers: authoritative source records, approval controls. Source: ADR-0015, private req. 15.
- **Invoice and order summary PDFs.** Blockers: seller and VAT legal fields, numbering, correction rules (Q7). Placeholder permissions: `invoices.read`, `invoices.issue`, `invoices.download`. Source: private req. 0016 register.
- **Weekly financial statement, VAT report, PDF report export, accounting integration.** Blockers: Q7, accounting advice. Source: private req. 15.
- **Profit and cost attribution.** Blockers: Q13. Source: ADR-0015.

## Channels and integrations

- **Facebook and WhatsApp connectors, a shared inbox, broadcasts.** Blockers: provider contracts, consent, opt-out, webhook reliability. Source: private req. 17.
- **Operational email notifications.** No mail provider exists; `src/lib/email.ts` only validates addresses. Blockers: recipients and escalation (Q12). Source: private req. 0016 register.
- **Automatic customer messages** (confirmations, reminders). Today, customer contact is manual. Source: private req. 0012/17.

## Access and security

- **MFA (enrollment, challenge, recovery).** Source: ADR-0003.
- **User invitations and password recovery.** Today, admins set temporary passwords. Blockers: identity policy (Q10). Source: private req. 0009.
- **Admin UI in Finnish and Vietnamese.** Admin is English only. Source: private req. 0016 register.
- **Rate limiting on public endpoints** (order, review submission). Source: private req. 10.
- **Customer consent read view.** Placeholder permission: `customers.consent.read`. Source: private req. 09.
- **Package read permission.** Placeholder permission: `catalog.package.read`. Source: private req. 09.

## Platform / multi-tenant

- **Multiple shops: Platform Admin, shop provisioning, subscriptions, entitlements.** Today, one `SHOP_ID` (ADR-0007). Blockers: tenant isolation model, billing boundary. Source: private req. 16.

## Operations

- **A scheduler and a durable outbox worker** for time-based automation. Today it runs manually (ADR-0006). The `outbox_jobs` table exists but nothing uses it (Q3).
- **Scheduled customer-retention runs** (for example a daily cron). Today, `scripts/customer-retention.ts` is run manually. Source: ADR-0018.
- **Redact personal data in order snapshots** with an audited job (dry run, batch limit). Blockers: legal retention periods (Q5). Source: ADR-0019.
- **Remove the finished Better Auth cutover tooling** (planned as the next PR): the cutover, canary, rehearsal, manifest, backup-verify, and smoke scripts with their npm scripts and tests, and the variables listed under "Left over" in [environment](../engineering/environment.md). Move seed-only shop and product values from `.env.example` into a seed fixture file, make `SHOP_TIMEZONE` a single source of truth, and drop `RELEASE_SHA`/`GIT_COMMIT_SHA` fallbacks.
- **Automated encrypted database exports and a restore drill.** Today only pre-migration Turso copies exist ([operations](../engineering/operations.md#backups)).
- **Automated browser tests** for the flows in the [manual end-to-end test plan](../engineering/e2e-manual-test-plan.md).
