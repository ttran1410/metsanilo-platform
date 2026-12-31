---
status: future
area: roadmap
code:
  - src/domain/seasons.ts
  - src/db/schema.ts
  - src/domain/shared-seasons.ts
  - src/domain/admin-season-actions.ts
  - src/domain/season-mapping.ts
  - src/domain/availability-resolver.ts
  - src/domain/availability.ts
  - src/domain/orders.ts
  - src/app/admin/seasons/season-panel.tsx
  - src/domain/admin-search.ts
  - src/domain/season-reconciliation.ts
  - src/domain/customers.ts
  - src/app/admin/reports/reports-workspace.tsx
  - src/domain/season-cutover.ts
  - src/domain/dashboard.ts
  - src/app/api/admin/seasons/schema.ts
  - src/app/api/admin/products/[id]/route.ts
  - src/domain/order-intake.ts
last_verified: 2026-12-31
---

> **Status: in progress.** Tracked by [GitHub epic #476](https://github.com/ttran1410/metsanilo-platform/issues/476) (implementation #477–#489, follow-ups #713 and #755–#764). The original plan dates from 2026-12-16. The review below distinguishes approved behavior from gaps at b9e0343. #477 to #489 exist in code: schema, lifecycle rules, admin APIs, the mapping tool for existing harvest seasons, the Seasons screens, the Products harvest panel and groups, the review of order season links, the customer timeline by season, season reports, order filters and target progress, and sales, planning, storefront and order edits behind `SHARED_SEASONS_ENFORCED`. #489 adds the cutover check, the closing of days without a harvest season, and a rehearsal test. Keep the switch off in production until the owner runs the [season cutover](../engineering/operations.md#season-cutover): with it on, a harvest season without a shared season cannot sell. Removing the old columns is not planned yet.

# Shared seasons and product harvest assignments

## 1. Purpose and scope

[GitHub epic #476](https://github.com/ttran1410/metsanilo-platform/issues/476) tracks this proposed change from baseline 7d1b8a7. The product ownership fix in #475 is already present. Keep that boundary throughout migration. This plan covers commerce, staff workflows, historical reporting and release. It does not authorize production operations.

## 2. Definitions

A season is a shop-wide named period. An assignment is one berry's harvest window within that period. A reservation belongs to the exact availability context recorded at sale. Attribution identifies which assignment receives reporting credit. A legacy null reservation stays null even after attribution.

## 3. Requirements and constraints

| Decision | Required behavior |
|---|---|
| R1 | Parent dates contain each independent inclusive harvest window. Extend the parent first, or move both in one save (#710). |
| R2 | Parent and child each support Upcoming, Active, Paused and Completed. Archive separately. Pause never overwrites child status. |
| R3 | Both levels must be active for regular sales. Allow advance ordering against a valid future fulfillment date. |
| R4 | One assignment per product per season. Seasons may overlap. The same product's windows may not share a day. Use daily closures for interruptions. |
| R5 | Sum individual targets. Measure progress by fulfilled volume. Display ordered and reserved separately. |
| R6 | Block completion and archive with unfinished orders. Allow immediate pause and existing fulfillment. Permanently delete only unused records. |
| R7 | Include reconciled historical fulfillment in performance without changing capacity history. |
| R8 | Packages and prices remain product-wide. Preserve existing order snapshots. |
| R9 | No new orders, and no more litres on existing ones (#880), during a parent or harvest pause. No transfers between seasons or harvest assignments. |

## 4. Interfaces and data contracts

Keep harvest_seasons.id stable. Expose sharedSeasonId and assignmentId explicitly. Never reinterpret an existing seasonId query or foreign key. Use a unique shop/parent/product key and same-shop composite references where possible. Serialize overlap checks and writes in a transaction using existing.start <= proposed.end AND existing.end >= proposed.start, excluding the edited row. Revalidate child bounds on parent changes. Audit in the same transaction. Use conditional version updates and return STALE_VERSION on conflict.

Product routes resolve the exact assignment and parent. Shared routes own parent changes. Validate membership before responding. Return 404 for mismatched ownership, 403 for denied grants, 422 for invalid payloads and 409 for conflicting state through the existing response adapter. Preview/apply carries reviewed IDs and versions including explicit absences. Require authenticated shop context on every read and write.

Timeline response shape: `timelineBySeason: Array<{ sharedSeasonId: string | null, nameFi, nameEn, startDate, endDate, archivedAt, orderCount, fulfilledMl, orders }>`. Sort by start date descending then stable ID, unassigned last. Sort orders by fulfillment date then creation time and ID. Never synthesize membership from a year. Resolve explicit reviewed attribution first, otherwise use original assignment, otherwise unassigned. Use one shared projection for all consumers. Expose only fields allowed by existing customer permissions.

### Architecture and API references

- [Shared season storage and ER diagram](../architecture/system.md#shared-season-storage)
- [API contracts, clone payload and permission matrix](../product/availability.md#shared-season-api)
- [Order edits](../product/orders.md#edits-and-locking) and [ADR-0021](../decisions/0021-shared-season-ordering-policy.md)
- [Cutover and rollback](../engineering/operations.md#season-cutover)

### Operator decisions and workflows

A parent pause preserves individual statuses so resuming the shop-wide season cannot reopen a separately paused berry. The approved pause rule applies to all channels. A pause now refuses every new order with the switch on or off (#757). The owner also ruled out transfers after the initial move proposal, and order edits keep their harvest in both modes (#760). Never move an existing order between seasons. Cancel and separately book if needed. Reconciliation changes reporting only.

| State or dependency | Operator outcome |
|---|---|
| Active parent and harvest | Allow advance sales for eligible fulfillment days with sufficient capacity. |
| Upcoming | Prepare availability. Regular storefront ordering stays closed. Existing staff date exceptions for Upcoming are outside the pause decision. |
| Either level paused | No new orders, including phone overrides, and no more litres on existing ones (#880). Staff give a reason, shown until sales resume (#779). Continue fulfillment, cancellation and metadata edits. |
| Unfinished orders | Refuse completion and archive. |
| Completed or archived | No new sales. Archive the completed parent only after every harvest is completed or archived. Retain history. |
| Child assignments, capacity, orders or attribution links | Block hard deletion of the referenced record. Only remove unused records. |

```text
Seasons → 2027-1 → Blueberry · Active → Edit dates / Pause
                 → Raspberry · Paused → Resume
Products → Blueberry → Publishing → Add to season → Dates and target
Customers → Buying timeline → 2027-1 · 2 orders · 8 L fulfilled
                            → 2027-2 · 1 cancelled · 0 L fulfilled
                            → Unassigned
```

A delivered 5 L and picked-up 3 L count together. A reviewed 4 L historical delivery raises 8 L to 12 L without changing capacity. Test 101 orders, two identical season names, archived groups and unassigned records. The profile groups the whole history (#756).

### Implementation phases and dependencies

```mermaid
graph TD
  477 --> 478
  478 --> 479 & 481
  479 --> 480 & 482 & 484
  481 --> 482 & 483 & 484 & 486
  482 --> 483 & 489
  484 --> 485 & 488
  481 --> 485
  480 --> 486 & 489
  486 --> 487 & 488
  483 --> 488 & 489
  485 --> 489
  487 --> 489
  488 --> 489
```

1. Expand schema and preserve old reads (#477). Add lifecycle and API checks (#478–479).
2. Map reviewed groups with undo plans (#480). Build eligibility, planning, checkout and staff screens (#481–485).
3. Reconcile attribution and verify timeline, reports and aggregate targets (#486–488). Keep global operational queues independent.
4. Rehearse on populated disposable data (#489). Compare per-day balances and financial totals, test interrupted retries and rollback. Hold disputed dates closed. Production requires separate approval.

The diagram records original delivery order. Reopened acceptance tickets depend on their corrective work. Do not make fixes wait for the original ticket to close again.

### System-wide review at b9e0343

| Ticket | Area | Evidence in src/ | Acceptance check or gap |
|---|---|---|---|
| [#477](https://github.com/ttran1410/metsanilo-platform/issues/477) | Schema | `db/schema.ts` | 0052 preserves harvest IDs and nullable reservation links. 0053 refuses days, orders and harvests that cross shops or products (#781). Verify foreign shop rejection and two products sharing one parent after upgrading populated data.  |
| [#478](https://github.com/ttran1410/metsanilo-platform/issues/478) | Lifecycle | `domain/shared-seasons.ts` | Inclusive overlap checks and unfinished-order guards exist. Move a parent with two children, fail the second and verify all dates and audits roll back. See #763 for duplicate input.  |
| [#479](https://github.com/ttran1410/metsanilo-platform/issues/479) | Member API | `domain/admin-season-actions.ts` (`updateAdminSeasonMember`, `archiveAdminSeasonMember`, `deleteAdminSeasonMember`) | Edit, archive and delete name the assignment ID, duplicate batch members are rejected and audits use the staff ID. Fixed by #761, #762 and #763. |
| [#480](https://github.com/ttran1410/metsanilo-platform/issues/480) | Mapping | `domain/season-mapping.ts` | Preview groups before linking existing IDs. Retry the same approved batch and verify inverse mapping detects subsequent edits.  |
| [#481](https://github.com/ttran1410/metsanilo-platform/issues/481) | Eligibility | `domain/availability-resolver.ts:85` | New sales are rejected at either pause level, staff overrides included; advance orders and existing fulfillment still work. Fixed by #757. |
| [#482](https://github.com/ttran1410/metsanilo-platform/issues/482) | Planning | `domain/availability.ts:686` | Single-row preview and save share the eligibility and volume checks. Fixed by #758. |
| [#483](https://github.com/ttran1410/metsanilo-platform/issues/483) | Checkout and edits | `domain/orders.ts:46` | Edits keep the original harvest in both modes, paused intake is refused and stored volume survives a package resize. Fixed by #713, #757 and #760. |
| [#484](https://github.com/ttran1410/metsanilo-platform/issues/484) | Seasons UI | `app/admin/seasons/season-panel.tsx` | Exercise parent pause and child resume indicators. A replaced harvest asks staff to load the latest version (#761).  |
| [#485](https://github.com/ttran1410/metsanilo-platform/issues/485) | Products | `domain/admin-search.ts` | Check current, gap and upcoming filters before pagination. Verify the product editor returns to the parent. Separate authorization follow-up in #764.  |
| [#486](https://github.com/ttran1410/metsanilo-platform/issues/486) | Attribution | `domain/season-reconciliation.ts:145` | Preview a legacy delivery, link it with a reason, retry and reverse. Confirm totals change once and reservation IDs never change.  |
| [#487](https://github.com/ttran1410/metsanilo-platform/issues/487) | Customer timeline | `domain/customers.ts:350` | Grouping follows attribution over the whole history. Reconcile the oldest of 101 orders and check full counts and litres against Reports. Fixed by #756. |
| [#488](https://github.com/ttran1410/metsanilo-platform/issues/488) | Reports | `app/admin/reports/url-state.ts` | The selected season survives reload and browser history. Verify exports, order lists and date presets. Fixed by #759. |
| [#489](https://github.com/ttran1410/metsanilo-platform/issues/489) | Cutover rehearsal | `domain/season-cutover.ts` | Check double-sale blockers and rollback on disposable data. Dashboard accuracy (#755) remains separate from the database balance check. No production approval implied.  |
| [#713](https://github.com/ttran1410/metsanilo-platform/issues/713) | Snapshot integrity | `domain/orders.ts:382` | Resize a package after booking. Metadata edits must preserve volume, labels and price even on past or cancelled orders. Fixed. |
| [#755](https://github.com/ttran1410/metsanilo-platform/issues/755) | Dashboard | `domain/daily-stock.ts` | Closed legacy 100 L with 30 L owed plus 70 L replacement yields 70 L sellable, then 60 L after a 10 L sale. All commitments stay visible, and the capacity report shows the same figures. Fixed. |
| [#756](https://github.com/ttran1410/metsanilo-platform/issues/756) | Complete timeline | `domain/customers.ts:350` | Compute totals before paging. Compare a reconciled oldest order and identical season names across pages with Reports. Fixed. |
| [#757](https://github.com/ttran1410/metsanilo-platform/issues/757) | Pause | `domain/availability-resolver.ts:85` | Test phone override, public submit and admin create after either level pauses. No new row, order or reservation. Replaying an accepted idempotency key must not create another sale. Fixed. |
| [#758](https://github.com/ttran1410/metsanilo-platform/issues/758) | Preview | `domain/availability.ts:696` | Preview and apply must agree at equal versions. Revalidate if parent changes between requests. Fixed. |
| [#759](https://github.com/ttran1410/metsanilo-platform/issues/759) | Report navigation | `app/admin/reports/url-state.ts` | Reload a bookmarked archived season and compare exported totals. Clear the ID on selecting a date preset. Fixed. |
| [#760](https://github.com/ttran1410/metsanilo-platform/issues/760) | No transfers | `domain/orders.ts:46` | Both modes reject changes of reservation identity, with unchanged balances, payments and audit. Fixed. |
| [#761](https://github.com/ttran1410/metsanilo-platform/issues/761) | Replacement safety | `domain/admin-season-actions.ts` (`updateAdminSeasonMember`, `archiveAdminSeasonMember`, `deleteAdminSeasonMember`) | Recreate an assignment at version 1. All stale commands for the first ID must fail without touching its replacement. Fixed. |
| [#762](https://github.com/ttran1410/metsanilo-platform/issues/762) | Audit identity | `domain/admin-season-actions.ts` (`actorId`) | Change staff email between writes. Verify stable shop user ID and preserved historical evidence. Fixed. |
| [#763](https://github.com/ttran1410/metsanilo-platform/issues/763) | Batch validation | `app/api/admin/seasons/schema.ts:42` | Submit one assignment twice with consecutive versions. Reject the batch before any writes. Fixed. |
| [#764](https://github.com/ttran1410/metsanilo-platform/issues/764) | Product authorization | `app/api/admin/products/[id]/route.ts:33` | Delete-only users must get 403 before lookup for updates, including a no-op. Check no audit and preserve valid copy-only edits. Fixed. |

## 5. Acceptance criteria and execution order

Each work item below includes scope, independently verifiable outcomes and concrete tests. Dependencies are prerequisites for integration. Independent work may proceed once its prerequisites land.

### [#477](https://github.com/ttran1410/metsanilo-platform/issues/477) Add shared seasons and preserve harvest assignment IDs

Depends on #475 (merged).

Extend src/db/schema.ts and add forward-only Drizzle migrations. Add seasons with id, shop, FI/EN names, inclusive dates, status, notes, version, timestamps and archivedAt. Add nullable sharedSeasonId, version and archivedAt to harvest_seasons. Keep productId, dates, status, targetVolumeMl, notes, names and primary keys. Add optional reporting assignment for legacy orders.

**Acceptance criteria**

Enforce same-shop relationships, product consistency, valid windows and unique shop/season/product membership. Index shop/product/date and reporting joins. Preserve orders.seasonId and availability.seasonId as assignment IDs including null. Old writes remain readable during expansion.

**Verification**

Run db:generate after schema edits, inspect SQL and rehearse all migrations on empty and pre-upgrade disposable libSQL fixtures. Compare IDs, nulls, versions, reservations and money. Reject duplicate pairs, reversed dates and cross-shop links. Exercise old app writes.

### [#478](https://github.com/ttran1410/metsanilo-platform/issues/478) Enforce season lifecycle, membership and safe removal

Depends on #477.

Implement shared and assignment actions in src/domain with shop and actor checks, expected versions, atomic audit and dependency checks. Coordinate #368. Replace legacy window sync as authority behind the rollout switch.

**Acceptance criteria**

One inclusive product window per season inside parent bounds. Reject intersecting windows across seasons for that product even if paused. Parent pause preserves child states. Block completion/archive with unfinished orders. Reject deletion with assignments, availability, orders or reporting links. Preserve package and product guards. Prevent shrinking around dependencies or silently losing reservations.

**Verification**

Extend tests/seasons.test.ts with adjacent days, shared endpoints, leap dates, different berries, parent shrink and conflicting concurrent inserts. Race delete against assignment. Verify stale writes and failed audit roll back. Pause/resume with one paused child. Exercise archived dependencies and outstanding orders.

### [#479](https://github.com/ttran1410/metsanilo-platform/issues/479) Expose authorized season and product assignment APIs

Depends on #478.

Under /api/admin/seasons implement list/create, detail/edit/delete, status, archive and clone. Add /{id}/products collection and /{id}/products/{productId} member commands. Keep product routes as adapters using assignment IDs. Reuse executeAdminRoute and DomainError.

**Acceptance criteria**

Require catalog.product.read/write for corresponding catalog actions. Gate order metrics by appropriate permission. Validate IDs, real dates, integer ml, statuses and expected versions. Return both IDs explicitly. Clone configuration only into Upcoming. Preserve #359 ownership checks. Legacy create must require explicit parent by cutover.

**Verification**

Extend admin-product-season-route-contract and admin-module tests. Exercise both entry points, anonymous, wrong grant, wrong shop/product, malformed input, missing parent, stale version, duplicate assignment and correlation IDs. Verify clone copies no orders, capacity or fulfillment.

### [#480](https://github.com/ttran1410/metsanilo-platform/issues/480) Map existing harvest records to shared seasons with reviewed backfill

Depends on #479.

Build shop-scoped preview and apply for selecting or creating shared parents and mapping existing harvest IDs. Inventory unmapped rows, overlapping windows, duplicate pairs, existing future capacity and open orders. Never merge by name/year alone.

**Acceptance criteria**

Show before/after counts and conflicts. Apply reviewed versions transactionally in bounded batches with audit, retry and inverse mapping records. Keep originals and reservations. Block incompatible groups for operator resolution. Detect concurrent legacy creations before cutover.

**Verification**

Rehearse on sanitized local fixtures with identical labels, two 2027 seasons, missing mappings, overlapping blueberry and duplicate product pairs. Change a row after preview and expect no partial writes. Repeat apply and compare order, capacity, audit and financial totals.

### [#481](https://github.com/ttran1410/metsanilo-platform/issues/481) Centralize date resolution and ordering eligibility

Depends on #478.

Refactor availability-resolver.ts, seasons.ts and legacy product window readers. Separate matching by product and fulfillment date, planning eligibility, new sales and lookup of an existing reservation. Use shop business dates.

**Acceptance criteria**

Allow advance sales for future harvest dates when both levels are active. Require exactly one eligible assignment and its exact daily row for new sales after cutover. Fail closed on ambiguity, paused/completed/archive or missing parent. Preserve package, product, cutoff, capacity, sold-out and acceptance rules. Keep legacy lookups for existing reservations.

**Verification**

Table-test both statuses, boundaries, gaps, ambiguous imports, future preorders and two separated windows. Check OPEN cannot override pause, closed date or exhausted capacity. Verify legacy row cannot substitute and historical lookup survives archive.

### [#482](https://github.com/ttran1410/metsanilo-platform/issues/482) Make availability planning and batch operations assignment-aware

Depends on #481, #479.

Update availability.ts, workspace queries, URL state, plan schemas, batch-plan-request and planner UI. Resolve a shared filter to distinct assignments per product and date. Show harvest bounds, effective status and blockers. Support preparation while Upcoming.

**Acceptance criteria**

New rows require an assignment after cutover. Replace single product date checks in preview, apply and member edits. Recheck assignment and parent versions alongside row snapshots. Preserve atomic batch limits, permissions, cutoff flags and reservation floors. Never copy a sibling assignment ID.

**Verification**

Extend availability action, query, URL and batch tests. Preview two berries sharing a parent with different dates. Reject out-of-range dates and unassigned products. Change membership between preview and apply and verify full rollback. Test freeze, reopen, cutoff authorization, existing legacy maintenance and mixed batches.

### [#483](https://github.com/ttran1410/metsanilo-platform/issues/483) Align storefront, checkout, admin order creation and reservation edits

Depends on #481, #482.

Update availability.ts catalog, localized home/reserve/order form, order-intake.ts and orders.ts including preview and apply. Remove single product date gates. Resolve automatically on server for regular orders. Keep operations.ts historical entries separate.

**Acceptance criteria**

Only eligible dates display in FI/EN. No customer season selector. Recheck eligibility inside reservation transaction. Preserve idempotency, prices and integer units. Permit eligible date changes within the original assignment only. Pause permits existing fulfillment, cancellation and metadata edits. No legacy fallback for new sales.

**Verification**

Extend product-catalog, order-intake and order-api tests. Book both windows and reject gap. Pause between display and submit. Race last capacity and retry idempotency. Reject cross-season moves without releasing stock, test a same-window move, cancel/delete legacy and seasonal orders after mapping. Assert exact balances, audit and unchanged snapshots.

### [#484](https://github.com/ttran1410/metsanilo-platform/issues/484) Build Seasons workspace and operator lifecycle controls

Depends on #479, #481.

Add permission-aware navigation and /admin/seasons list, detail, create, clone and edit. Multi-select products, set windows, targets and states. Test partial success by assigning two products with one conflict. Retry only the failed product. Link to filtered availability and orders. Show configured and effective status separately.

**Acceptance criteria**

Show affected products and blockers before parent commands. Preserve individual pauses on resume. Explain archive versus delete. Show actionable date conflicts, stale refresh, loading, empty and retry states. Reuse assignment form in Products. Keep metrics pending until reporting integration.

**Verification**

Test role visibility and API denial, keyboard focus, mobile layouts and failed reload. Create two seasons with the same berry, clone into new dates, pause a child then parent and resume. Verify unresolved orders block closure and dependent records cannot be deleted.

### [#485](https://github.com/ttran1410/metsanilo-platform/issues/485) Replace product tracker and single-window catalog filters

Depends on #484, #481.

Update Products tracker, create/edit, detail, previews, readiness, filters, admin-search and product adapters. Reuse assignment UI. Coordinate #369. Retire fallback goal creation and writes that overwrite one product window. Keep package pricing product-wide.

**Acceptance criteria**

Assign an existing season, edit harvest dates and target, pause, archive or remove participation and deep-link to parent. Shared edits stay in Seasons. Unassigned products can be prepared but cannot sell. Compute filter membership before pagination and counts. Keep failures distinct from empty lists.

**Verification**

Test a berry with July and September windows, August gap, pending season, paused parent and inactive product. Check lists, counts, previews, URL restoration, stale responses when switching products and cross-workspace refresh. Verify product edits cannot change other harvest windows.

### [#486](https://github.com/ttran1410/metsanilo-platform/issues/486) Reconcile historical orders without changing reservations

Depends on #480, #481.

Use GET /api/admin/seasons/reconciliation/preview and POST /api/admin/seasons/reconciliation/apply with a restricted admin review screen. Resolve reporting assignment from reviewed historical link or original assignment. Match by shop, product and fulfillment date. Preserve historicalEntry and original nulls.

**Acceptance criteria**

Separate unique suggestions, ambiguous, missing and conflicting rows. Require explicit review, permission and reason for corrections. Recheck order and assignment versions, audit previous/new links and support idempotent retries. Never change reservation IDs, payment, fulfillment or price. Prevent stale attribution after operational edits.

**Verification**

Use operations.ts manual entries, legacy fulfilled/cancelled orders, active legacy reservations and archived seasons. Apply twice, reverse a mapping, race a correction and deny unauthorized access. Verify zero capacity changes and correct release on subsequent cancellation. Compare financial and order counts.

### [#487](https://github.com/ttran1410/metsanilo-platform/issues/487) Group the customer Seasonal Buying Timeline by actual season

Depends on #486.

Replace Summer + year in src/domain/customers.ts, customer-profile.ts and customers-workspace.tsx with ordered timelineBySeason groups keyed by stable shared ID. Use the reporting assignment and a shop-scoped left join. Include display names, dates, archived state, product and order details.

**Acceptance criteria**

Separate two same-year or same-name seasons. Combine berries from one season. Keep unassigned history visible under Unassigned with year as context only. Each order appears once. Distinguish all orders from fulfilled litres. Preserve profile access, lifetime metrics, retention and anonymization. Refresh after reconciliation.

**Verification**

Test customer profile API and UI with two 2027 seasons, cross-year season, repeated names, two products, null date, unassigned, archived, cancelled, no-show and historical fulfilled orders. Reassign and reload. Assert stable ordering, no duplicates, totals, no cross-shop leakage and no per-order query loop.

### [#488](https://github.com/ttran1410/metsanilo-platform/issues/488) Unify season reporting, order filters, review context and targets

Depends on #486, #483, #484.

Replace Reports June 1 preset with real season selector. Update domain summaries, orders list/search/queue, review detail, Seasons and Products metrics. Add sharedSeasonId filter while preserving seasonId assignment semantics. Audit dashboard, exports and packing views for filter parity.

**Acceptance criteria**

Count PICKED_UP and DELIVERED once including mapped history. Sum individual targets in ml and distinguish missing goals. Show reserved and ordered separately. Filter before sorting, pagination and totals. Keep global dashboard counts and daily work queues independent unless explicitly filtered. Preserve independent date presets.

**Verification**

Use overlapping seasons with same-year orders. Compare filtered results, exports where available, reviews and customer totals. Verify cancelled, no-show, refunded, archived and unassigned cases, zero denominator, missing targets and overachievement. Test role restrictions, URL reload, empty pages and global count parity.

### [#489](https://github.com/ttran1410/metsanilo-platform/issues/489) Rehearse migration and gate mandatory seasonal ordering

Depends on #480, #482, #483, #485, #487, #488.

Update seed fixtures, preflight, migration runbook, architecture and invariants. Stage expand → compatible app → reviewed mapping → reconcile → enforce. Inventory legacy future rows and outstanding reservations. Prepare replacement capacity only after accounting for existing commitments.

**Acceptance criteria**

Block cutover on unresolved sellable windows, duplicate or unassigned future capacity, incompatible clients or mismatched balances. Prevent dual sale of legacy and seasonal stock. Preserve historical nulls. Document stop conditions, safe rollback to compatible code and separately approved production steps. Defer column removal.

**Verification**

Run npm run verify:release -- main plus populated upgrade rehearsal, rerun and interrupted-batch recovery. Compare per-day available/reserved ml and order totals before/after. Smoke-test both locales, admin roles, legacy cancellation and new sales. Simulate rollback without reopening stale inventory. Record evidence without customer data.

## 6. Test automation strategy

Start with failing regression cases in the named Vitest suites. Use temporary file databases, two shops, staff with split permissions and a fixed Helsinki clock. Exercise concurrency from independent connections. Assert unchanged rows, versions, balances and audits on rejection. Pair API tests with browser checks for operator and bilingual customer journeys. Compare query counts and timing for a long customer history before and after the change. Run the quick gate per change and release gate on the integrated branch.

## 7. Rationale and system inventory

| Current evidence | Consequence |
|---|---|
| src/domain/customers.ts builds Summer plus year and customers-workspace.tsx displays timelineByYear | Change domain, profile type, API consumer and UI together. Keep old field through compatibility if needed. |
| reports-workspace.tsx uses June 1 through today | Select a real shared ID. Date filters alone mix overlapping seasons. |
| seasons.ts syncs one legacy window. availability.ts, orders.ts, order-intake.ts and admin-search.ts read product dates | Replace every gating read before retiring sync. Never bridge the gap between harvests with a min/max range. |
| orders.ts uses stored IDs to release capacity. operations.ts creates historical entries with null IDs | Preserve exact lookup and separate reporting links. |
| reviews.ts joins via order season. Dashboard tracks today's operations | Use shared attribution for review context. Keep daily workloads based on operational dates. |
| scripts/preflight.ts inspects legacy rows. Seed and story fixtures use product dates | Add upgraded and legacy fixtures. Keep existing preflight checks. |

Regression-only surfaces include notification links, packing slips, manager workflows, marketing consent, storefront themes and seasonal copy. Verify navigation, permissions and order snapshots. A seasonal word in a label does not establish a data relationship.

## 8. Dependencies and rollout

Use existing Drizzle/libSQL migrations, Better Auth membership, admin module, locale formatters and transaction boundaries. Expand first. Keep shared writes gated until all readers understand both models. Freeze legacy assignment creation during final reconciliation and drain old writers. Recheck deltas and record a signed-off balance comparison per shop, product and day. Hold any date with unresolved commitments closed. Never publish legacy and replacement capacity simultaneously. Roll back to a compatible reader with sales closed for disputed dates. Preserve mappings and audits. Contract obsolete fields in a separate reviewed migration only after old clients retire.

## 9. Examples and edge cases

Blueberry ends August 15 in 2027-1 and begins August 16 in 2027-2. August 15 as the second start conflicts. Raspberry may overlap both. Pause Raspberry, pause the parent, resume the parent and confirm Raspberry remains paused. A customer with 5 L delivered blueberries and 3 L picked-up raspberries in 2027-1 sees one 8 L group. A cancelled 2 L order in 2027-2 remains visible with zero fulfilled litres. Mapping a 4 L historical delivery into 2027-1 raises that group to 12 L without changing reservations.

## 10. Validation criteria

Require all issue checks, no duplicate attribution, unchanged financial totals, explainable per-day capacity, zero unresolved future sellable rows and a successful populated rollback rehearsal. Require orders.season_link for reconciliation. Count PICKED_UP and DELIVERED toward fulfillment. Distinguish missing targets and use only targeted harvests for target progress. No production data was inspected.

## 11. Related references

[Migration runbook](../engineering/database-migrations.md) · [Atomic availability batches](../decisions/0005-atomic-availability-plan-batches.md) · [Release](../engineering/release.md)
