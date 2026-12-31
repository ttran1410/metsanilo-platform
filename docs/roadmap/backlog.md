---
status: future
area: roadmap
code:
  - src/lib/permissions.ts
last_verified: 2026-12-31
---

# Feature backlog (not built)

## How to use this file

- Every item below is **not in the code** as of `last_verified`. Planned dates are intentionally not given.
- When a feature ships, delete its line here and describe it in `docs/product/` (and add a decision in `docs/decisions/` if it sets a durable rule).
- "Placeholder permissions" are codes in `COMING_SOON_PERMISSIONS` (`src/lib/permissions.ts`). Nothing checks them yet, and the Users screen does not show them.
- "Source" points to a tracked decision (ADR-NNNN) or a GitHub issue, when one exists.
- Open business or legal questions that block an item are in [`open-questions.md`](open-questions.md) (Q-numbers).

## Storefront

- **Contact form with an admin message queue.** Planned as the website chat and inbox: [design](../design/inbox-chat-waiting-list/README.md), [#1192](https://github.com/ttran1410/metsanilo-platform/issues/1192).
- **"Become a Picker" page and application workflow.** Designed and approved: [design/pickers](../design/pickers/README.md), #1182. The list in the admin is built ([pickers](../product/pickers.md), #1185); the page and form are #1186. Before the page is turned on: the privacy notice, and the answers in [Rules to check](../design/pickers/plan.md#rules-to-check-before-you-invite-people).
- **Fixed-page CMS (fi/en drafts, preview, publish, revision restore).** Today, content is edited in Settings. Placeholder permissions: `cms.read`, `cms.edit`, `cms.publish`, `cms.preview`.
- **Customer accounts, online payment, promotions, markets.** Blockers: payment provider, consumer terms (Q6).

## Orders and fulfilment

- **Pickup time overrides by weekday or date, and active dates for each location.** Today there is one `shops.pickup_time`. Placeholder permissions: `pickup.read`, `pickup.write`.
- **Google driving-distance delivery pricing.** 5 km by shortest driving route, a free-delivery litre threshold, and a local fee. When anything is unclear, fall back to "Delivery to be agreed". Blockers: Google billing, EEA terms, processor agreement, credential approval; business values (Q11). Placeholder permissions: `delivery.read`, `delivery.write`. Current behavior: [orders](../product/orders.md#pricing-and-totals).
- **Postal zones and route optimisation.**
- **Picker purchases, part B (#1191).** Litres, two quality levels, payment and the picker's own totals are built ([pickers](../product/pickers.md#litres-and-payments-1191)). Still to do for the same release: the download for the accountant, deleting purchases 6 years after the end of their year, and removing the phone and other details of a picker with purchases after 24 months or when they ask. Before the release the accountant confirms what the record holds and the 6 years. Picker costs in Reports stay open ([open questions](open-questions.md)).
- **Restrict order hard-delete to test or draft orders.** Needs a test/draft classification. Source: ADR-0016, Q2.
- **Shared season follow-ups.** [Delivery and acceptance checks](shared-seasons.md) under #476 cover #755, #756, #758 and #759. See [current behavior](../product/availability.md#shared-season-api) and [ADR-0021](../decisions/0021-shared-season-ordering-policy.md).

## Availability

- **Month and table views, a season filter, and the day's orders on the Availability page.** Removed in #950 until they have a better design (owner decision, 29 December 2026). Orders of a day are in Orders, through "See the orders".
- **Availability override.** Placeholder permission: `availability.override`.
- **Kilogram capacity units.** Today, capacity and orders are litres only ([availability](../product/availability.md)).
- **Append-only capacity history**, so reports can show the plan as it was at any time.

## Catalog and media

- **Browser icon of the shop.** The API stores `shops.faviconUrl`, but `src/app/layout.tsx` always uses `/icon.svg`. Use it there and offer the row again in `src/app/admin/media/shop-photos.tsx` (hidden by the owner, 29 December 2026).
- **Catalog preview.** Placeholder permission: `catalog.preview`.
- **Media delete and a primary-image action.** Placeholder permissions: `media.delete`, `media.primary_image`.
- **Sanitise SVG uploads.** `src/app/api/admin/media/route.ts` accepts `image/svg+xml` without sanitising it. Source: security review.
- **Video media and a free-form theme editor.**

## Reviews

- **Private order link (#1214).** The customer follows the order and reviews it on one private page. The base, the page with its review form and the staff card are built ([orders](../product/orders.md#the-customers-private-link-srcdomainorder-linksts-1217)); the link at reservation and in the confirm and ready messages, the rest of the page before the handover and "I can't come" are not (#1220, #1221). Plan: [../design/private-order-link/](../design/private-order-link/README.md).
- **“Added by the shop” on reviews that staff wrote down.** Not before 200 reviews or 3 seasons (owner, 2026-12-30).
- **Edit a review's display text.** Placeholder permission: `reviews.edit_display`. Source: ADR-0014.
- **Publication confirmation step.** Placeholder permissions: `reviews.confirm_publication`, `reviews.write`. Source: ADR-0014.

## Reporting and finance

- **Expenses, suppliers, external purchases, quality rates.** Blockers: authoritative source records, approval controls.
- **Invoice and order summary PDFs.** Blockers: seller and VAT legal fields, numbering, correction rules (Q7). Placeholder permissions: `invoices.read`, `invoices.issue`, `invoices.download`.
- **Weekly financial statement, VAT report, PDF report export, accounting integration.** Blockers: Q7, accounting advice.
- **Profit and cost attribution.** Blockers: Q13.

## Channels and integrations

- **Facebook and WhatsApp connectors, a shared inbox, broadcasts.** The shared inbox is planned in [#1192](https://github.com/ttran1410/metsanilo-platform/issues/1192); the connectors come after it. Blockers: provider contracts, consent, opt-out, webhook reliability.
- **Operational email notifications.** No mail provider exists; `src/lib/email.ts` only validates addresses. Blockers: recipients and escalation (Q12).
- **Automatic customer messages** (confirmations, reminders). Today, customer contact is manual.

## Access and security

- **MFA (enrollment, challenge, recovery).** Source: ADR-0003.
- **User invitations and password recovery.** Today, admins set temporary passwords. Blockers: identity policy (Q10).
- **Admin UI in Finnish and Vietnamese.** Admin is English only.
- **Rate limiting on order submission.** The shared limit exists ([request limits](../architecture/system.md#request-limits), #1194); `POST /api/public/orders` does not use it yet.
- **Customer consent read view.** Placeholder permission: `customers.consent.read`.
- **Package read permission.** Placeholder permission: `catalog.package.read`.

## Platform / multi-tenant

- **Multiple shops: Platform Admin, shop provisioning, subscriptions, entitlements.** Today, one `SHOP_ID`. Blockers: tenant isolation model, billing boundary.

## Operations

- **A scheduler and a durable outbox worker** for time-based automation. Today it runs manually (ADR-0006). The `outbox_jobs` table exists but nothing uses it (Q3).
- **Scheduled customer-retention runs** (for example a daily cron). Today, `scripts/customer-retention.ts` is run manually. Source: ADR-0018.
- **Redact personal data in order snapshots** with an audited job (dry run, batch limit). Blockers: legal retention periods (Q5). Source: ADR-0019.
- **Tidy the environment template.** Move seed-only shop and product values from `.env.example` into a seed fixture file.
- **Automated encrypted database exports and a restore drill.** Today only pre-migration Turso copies exist ([operations](../engineering/operations.md#backups)).
- **Automated browser tests** for the flows in the [manual end-to-end test plan](../engineering/e2e-manual-test-plan.md).
