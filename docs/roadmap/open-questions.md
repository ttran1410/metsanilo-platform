---
status: future
area: roadmap
code:
  - src/domain/reports.ts
  - src/domain/orders.ts
  - src/domain/order-input.ts
  - src/domain/customers.ts
  - src/lib/permissions.ts
  - src/app/admin/portal-auth.ts
  - src/db/schema.ts
last_verified: 2026-12-28
---

# Open questions

These questions are unanswered and block or shape future work. Each one lists what the code does **today**; that behavior stays the rule until the question is answered. When one is answered, record the answer in `docs/decisions/` and delete the entry here.

"Owner" means the person or role who must decide. Business, Legal, and Operations are all the shop owner unless someone else is named.

## Product and engineering

**Q1. Which date should sales and payment reports use?**
- Context: the original reporting decision said fulfilled sales count on the first `PICKED_UP`/`DELIVERED` completion time, and payments and refunds count on their `recorded_at` time.
- Code today: `getReport` (`src/domain/reports.ts`) filters and groups every metric by `orders.fulfillmentDate`, and loads only the payments of those orders.
- Options:
  - (a) Keep the fulfilment date (current code).
  - (b) Implement completion time and `recorded_at` per metric.
- Owner: shop owner (business), then engineering.

**Q2. Should order hard-delete be limited to test or draft orders?**
- Context: ADR-0016 says only test orders or unsubmitted drafts with no dependencies may be deleted.
- Code today: `deleteManagerOrder` (single delete and `POST /api/admin/orders/batch-delete`, permission `orders.delete`, Admin-only by default) blocks only orders with net payments above zero. It deletes orders in any status together with their notes and payments, and releases capacity for active orders (`NEW`–`OUT_FOR_DELIVERY`). An `order.permanently_deleted` audit entry remains.
- Options:
  - (a) Add a test/draft flag and enforce the rule.
  - (b) Allow only closed or cancelled unpaid orders.
  - (c) Accept the current behavior and update ADR-0016.
- Owner: shop owner.

**Q3. Drop or keep the `outbox_jobs` table?**
- Context: the table exists in `src/db/schema.ts`, but no code reads or writes it. ADR-0006 runs automation manually.
- Options:
  - (a) Drop it with a migration.
  - (b) Keep it for a future outbox worker (see backlog).
- Owner: engineering, with shop owner approval for the migration.

**Q4. Should Staff get `orders.refund` by default?**
- Code today: Staff defaults do not include `orders.refund`. Admin and Manager have it, and Admin or Manager can grant it to individual Staff users.
- Owner: shop owner.

**Q17. Should external and historical orders accept custom order channels?**
- Code today: Settings lets staff add custom order-source keys, but `/api/admin/orders/external` and `/api/admin/orders/historical` accept only the six default keys.
- Options: accept every active configured source, or restrict custom sources to display only.
- Owner: shop owner, then engineering.

**Q18. Should the menu hide "To confirm", "Packing" and "Pickup desk" from people who cannot change an order's status?**
- Context: the menu hides shortcuts to work a person may not do, such as Plan capacity and Possible duplicates. No standard role is affected, only a person who has `orders.read` without `orders.transition`.
- Code today: `adminNavigation` (`src/app/admin/portal-auth.ts`) shows all three to everybody with `orders.read`.
- Options:
  - (a) Hide only To confirm (recommended): it is only for confirming, while the other two are also useful to read and are main buttons on a phone.
  - (b) Keep all three.
  - (c) Hide all three.
- Owner: shop owner.

## Legal and compliance

**Q5. What are the legal retention periods?**
- Context: the periods for order snapshot PII, backups, audit entries, and accounting documents are not documented.
- Code today:
  - Customer profiles become eligible for anonymisation after 24 months (ADR-0018).
  - Order snapshot PII is kept indefinitely (ADR-0019).
  - Audit entries are never purged.
- Blocks: order-snapshot redaction, any purge job.
- Owner: Legal / accounting adviser.

**Q6. What do consumer terms say about withdrawal for perishable goods?**
- Context: seller disclosures, when a contract forms (today the storefront sends a "reservation request" that staff confirm), and how the right of withdrawal applies to berries.
- Code today: no terms are shown as a contract; the privacy notice is in `src/app/privacy-notice.tsx`.
- Owner: Legal (Finnish consumer-law review).

**Q7. Which legal fields do VAT and invoices need?**
- Context: invoice eligibility, numbering, seller fields, VAT text, and correction or credit-note rules.
- Code today: no invoices. The placeholder permissions are `invoices.*`.
- Blocks: invoice and order-summary PDFs, VAT reports.
- Owner: shop owner with an accounting adviser.

**Q8. Is the company a microenterprise under Finnish accessibility law?**
- Context: the exemption depends on employee count and turnover. WCAG 2.2 AA stays the product target either way.
- Owner: shop owner (Legal).

**Q9. Which hosting region, subprocessors, and analytics are acceptable?**
- Context: hosting is on Vercel and Turso. The region and subprocessor list are not recorded in tracked docs.
- Code today: no analytics and no cookie banner.
- Owner: shop owner (privacy).

## Identity and operations

**Q10. What is the identity policy?**
- Context: user invitations, password recovery, service identities, and when MFA returns as a gate. ADR-0003 lists the revisit triggers.
- Code today: admins create users with temporary passwords (`shop_users.password_reset`). There is no invitation, self-service recovery, or MFA.
- Owner: shop owner.

**Q11. What are the delivery business values?**
- Context: delivery origin, maximum distance (5 km proposed), free-delivery litre threshold, and local fee. The previously discussed defaults were 20 L and €3.
- Code today: every delivery fee is entered manually ([orders](../product/orders.md#pricing-and-totals)).
- Blocks: Google delivery pricing.
- Owner: shop owner (operations).

**Q12. Who receives email notifications, and how do alerts escalate?**
- Context: notification categories, recipients, and how often a reminder repeats.
- Code today: in-app notifications only. The overdue reminder for `NEW` orders fires once after 15 minutes (ADR-0006).
- Owner: shop owner (operations).

**Q13. How are staff paid, and how are costs attributed?**
- Context: default picker rates. Should cost belong to the picking date or to an accounting allocation date?
- Blocks: picker earnings, profit reports.
- Owner: shop owner.

**Q14. Who owns each deferred capability?**
- Context: the old UI-redesign decision listed deferred capabilities (MFA, invoices, CMS, picker records, admin i18n, email delivery, contact forms, platform features, integrations, advanced finance, video, dark mode) without owners. These are now in `backlog.md`.
- Owner: shop owner, who assigns an owner when an item is picked up.

## Settled by code

These looked open in earlier plans. The code now settles them, and the code is the rule.

- **Contact requirement.** A customer must give a mobile number **or** a Facebook profile. Email is optional. The old rule said mobile was mandatory. See `src/domain/order-input.ts`.
- **Customer anonymisation permission.** The anonymize route enforces `customers.anonymize`, which closes the gap recorded in the old private decision. See `src/app/api/admin/customers/[id]/route.ts`.
- **Late cancellations release capacity (#528).** Every cancellation, rejection, and no-show from an active status returns the volume to sale for that date, with no write-off prompt. See [orders](../product/orders.md).
- **Order lifecycle states.** The code implements the states and transitions documented in [orders](../product/orders.md).
