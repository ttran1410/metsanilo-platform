---
last_updated: 2026-12-18
document_type: reference
---

# Domain rules and invariants

This current-state reference identifies business facts maintainers must preserve. Executable domain code and tests remain the implementation evidence. Use [Current product scope](current-product-scope.md) to distinguish shipped, partial, deferred, and unknown capabilities before treating a request as an existing contract.

## Shop isolation and units

Every read/write must be scoped to `env().SHOP_ID`; action contexts additionally assert actor/shop consistency. Money is integer cents, and an order total (item subtotal plus delivery fee) must itself be a safe integer; volume and capacity are integer millilitres. Dates are business dates interpreted using the configured shop timezone, not the browser timezone.

## Orders and capacity

- Public order input is normalized and validated before persistence (`src/domain/order-input.ts`).
- Order creation, edits, status transitions, payment, refunds, deletion, and capacity changes use database transactions in `src/domain/orders.ts` and related admin actions.
- Capacity is reserved/released in millilitres and guarded by availability flags, remaining capacity, and conditional updates. A failed conditional update is a conflict, not a reason to retry blindly.
- An order's stored season ID identifies its reservation context. A null ID identifies legacy availability, even if a season is later added for the date. Cancellation, deletion, and order edits release capacity from that original context. Metadata edits preserve it. Order edit previews report target capacity after releasing the original reservation. Only edits using the same availability row can reuse that volume. A missing or insufficient original reservation blocks a capacity change.
- Mutable order operations use `orders.version`/`expectedVersion`; stale writes return `STALE_VERSION`.
- Idempotency keys are shop-scoped and must not cause duplicate order/capacity effects. [TODO] Document exact idempotency retention/cleanup; it is not established by inspected implementation.
- Lifecycle transitions are centralized in `src/domain/order-transitions.ts`; fulfillment method and unresolved delivery fees constrain legal transitions.
- Completed/closed order statuses (`PICKED_UP`, `DELIVERED`, `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW`, `CUSTOMER_DECLINED`, `REFUNDED`) lock core items, quantity, date, method, and pricing across order edit, dedicated pricing, and delivery-fee mutations; rejected writes return `ORDER_LOCKED` and leave price, version, and audit unchanged. Details stay editable on the edit page: Order Source, Facebook profile, and customer contact info (name, phone, email, address). The detail page, inspector, and order list keep the edit link on closed orders, labelled "Edit details" instead of "Edit order", for users with `orders.update`. Payment, refund, note, archive, and delivery-exception workflows remain separate audited operations.
- Paid orders cannot be deleted; refunds cannot exceed paid amounts; delivery orders require a resolved delivery fee before applicable handover states.
- Order sources are reference data for order screens: `GET /api/admin/order-sources` needs `orders.read` or `settings.sources.read`; creating, editing, and deleting sources still needs `settings.sources.manage`. When the list can't load, screens fall back to `DEFAULT_ORDER_SOURCES` (`src/lib/order-sources.ts`), the same list a new shop is seeded with (#604 B1).
- Payment visibility in order views (#455): payment data needs payment access, meaning `orders.payment.read` or `orders.payment.write`. `orders.read` alone still returns the order itself (prices, fee, and total), its notes, and its activity log. Without payment access, `getAdminOrderDetail` and `getAdminOrderEditData` leave out `payments` and `paymentSummary` entirely rather than sending them empty. The order list (`getAdminOrders`) leaves out `paidCents`, `outstandingCents`, and `paymentStatus`, ignores the `unpaid` filter and the payment sort, and triage skips the unpaid-balance reason. The quick-view counts leave out `UNPAID` and count triage the same way, including the navigation badge. In the activity log, payment, refund, pricing, and delivery-fee events keep their action, actor, and time but return empty details, and `order.updated` loses its `*Cents` fields. The detail page shows a permission note in place of the balance; the list shows the total without paid state, sort, or the Unpaid view; the inspector and pickup terminal show totals only. The paid-order rules for deletion and fee changes still apply on the server. CSV export is unchanged and needs `orders.export`.
- Item price and refund permissions (#603): an agreed item price other than the catalog price or the order's current price needs `orders.pricing`, on `PUT /orders/{id}/pricing` and `PATCH /orders/{id}`. Without it the pricing form still sets or corrects the delivery fee under the fee rule below, and the edit form can keep the current price or return to the catalog price. Refunds (`POST /orders/{id}/refund`) need `orders.refund`; `orders.payment.write` records payments only. MANAGER and ADMIN have both by default and STAFF has neither. Existing STAFF users are not granted them automatically.
- Delivery-fee permission: setting a pending fee (`null` to a value) needs `orders.update`. Changing or clearing a fee that is already set also needs only `orders.update` while the order is `NEW`, `CONFIRMED`, `PICKING`, or `READY` and has no recorded payment (the correction window, #603); after dispatch or the first payment, whichever comes first, it needs `delivery.override`. Leaving the fee unchanged needs nothing extra. `assertDeliveryFeeChangeAllowed` enforces this on every fee path (`PUT /orders/{id}/delivery-fee`, `PUT /orders/{id}/pricing`, and `PATCH /orders/{id}`) and refuses with `403 FORBIDDEN` without changing the order. A pickup order's stored `0` is not a delivery fee: switching to delivery without a fee leaves it pending. A fee entered at order creation needs only `orders.create`. `order.delivery_fee_set`, `order.pricing_updated`, and `order.updated` record the signed-in user.
- Dashboard money figures follow what each one is for (#455). Recognized sales ("Fulfillment summary") needs `reports.sales.read`, the same as the Sales report. Booked, Collected, and Due at handover ("Today's payments") and unpaid-balance attention items need payment access (`orders.payment.read` or `orders.payment.write`). `getDashboard` leaves out each figure the user can't see, and the dashboard hides it while the rest of the panel stays; without payment access "Today's payments" shows a permission note. Fulfilled litres and order counts need only `dashboard.read`.
- Customer names and contact details follow `orders.read` outside the Orders module (#604). Without it, `getDashboard` returns waiting new orders and attention items with `customerName`, `mobile`, `email`, and `facebookProfile` set to null, keeping references and ages. The availability workspace returns each date's order counts and litres, but order `id`, reference, customer, phone, price, and the date's revenue are null, and the fulfilment queues show counts only. The header triage count follows `orders.read` and the unread count follows `notifications.read`; `GET /api/admin/navigation-summary` needs one of the two, and the triage link shows only with `orders.read`.
- A customer profile (`customers.read`) includes the customer's orders with their totals, which carry no payment state. Its review list needs `reviews.read`; the rating and review count stay in its metrics, as in the customer list. Its New Order, order, and Manage reviews links show only with `orders.create`, `orders.read`, and `reviews.read`.
- Dashboard "Due at handover" sums the unpaid balance of each order for today that is not cancelled, rejected, or declined, order by order (final total, or item subtotal while the fee is pending, minus its `PAYMENT` entries, floored at zero). An overpayment on one order never offsets another order's balance, and refunds are not netted from collected payments.
- Dashboard attention and the navigation shortcut count non-archived orders across all fulfillment dates, matching the unfiltered Needs attention queue. The navigation and Orders quick counts aggregate in SQL and match `getOrderTriageReasons` with the Orders payment summary, including pending totals.
- Dashboard capacity and the three-day forecast sum every shop-scoped availability row for today and the next two days in SQL, with no row limit.
- Dashboard archive policy: archived orders are closed records. They are left out of the open workflow (attention, waiting new orders, unconfirmed deliveries, and the New through Ready stages, whose drill-downs show active orders only), but their fulfilled sales, litres, volume split, and payments stay in today's totals, as in Reports, and the Done drill-down includes archived orders.
- The Dashboard page requires `dashboard.read`, the same permission as `GET /api/admin/dashboard`. Its links to Orders, Availability, Reports, and Notifications appear only for users with that module's read permission; without it the figures stay visible as plain cards. Quick confirm and Run automation appear only with `orders.transition`, the permission both endpoints enforce.
- Every automation run first writes an `automation.run_started` audit entry with its trigger (`SCHEDULED` or `MANUAL`). A manual run records the initiating operator as that entry's actor. Transitions the run makes are still executed by `system`, and their `order.status_changed` details carry `automationRun` with the run ID, trigger, and initiator, so each change traces back to whoever started it.
- Dashboard manual refreshes, polls, and post-action reloads abort the previous request; only the latest request updates the data, error, and refresh state.
- Navigation and API-backed queue counts distinguish loading and unavailable states from a verified zero. Queue counts never fall back to filtered or paginated rows. Successful order mutations refresh counts independently of follow-up reads; successful dashboard, queue, and order-detail reloads also refresh navigation.

## Availability and catalog

Products/packages/availability are shop-scoped. Each product's default package must remain active and cannot be deactivated or deleted until another active package is explicitly made default; deleting a package referenced by an order is blocked. Product reorder commands move one product position in the complete shop-scoped storefront order, independent of the current search, filter, or page; the UI refreshes its current read model after a command so failed or uncertain requests do not leave optimistic ordering behind. Product-season member operations are scoped by shop, product, and season together; a season ID from another product must not be mutable through the product's route. Catalog mutation audits preserve the authenticated actor and commit atomically with their product/package changes. Public catalog visibility depends on active product/package, homepage/reserve flags, seasonal dates, availability, and same-day cutoff behavior. `manualSoldOut`, `acceptsOrders`, capacity, and cutoff overrides jointly determine whether an availability row accepts orders.

Creating a product also creates its first package with a price, so `POST /api/admin/products` and the New product page need both `catalog.product.write` and `catalog.package.write`. Product fields follow `catalog.product.write` and package changes follow `catalog.package.write` everywhere else, including the product detail view.

Products workspace status counters are shop-wide aggregates, independent of the current search, status filter, and pagination. In-season, upcoming, and archived counts use the shop's configured timezone; loading or unavailable counts must not be presented as zero.

Product availability-window edits atomically update the product, dependent availability state, and audit entry. They cannot exclude active orders or reserved availability; reservations are guarded again when out-of-window rows are closed. Expanding a window reopens only rows marked as closed by a previous window contraction, preserving staff closures; affected availability row versions advance with those changes. Season create/update/delete operations synchronize the product's legacy window under this same policy, and commit the season, product, availability, and season-audit changes in one transaction. Synchronization chooses the first `ACTIVE` season, otherwise a date-matched season, otherwise the season with the latest start date; when no season remains, it leaves the existing product window unchanged.

Deleting a harvest season removes its unreserved availability rows atomically. Orders and reserved availability retain their season context and block deletion; they must not be detached or silently discarded.

For today's date, the public catalog and order intake both apply the shop's same-day cutoff. An explicit `OPEN` override bypasses that cutoff; a null or `CLOSED` override follows it. `OPEN` does not bypass a closed date, manual sold-out state, or capacity reservation checks. Future dates do not use today's cutoff.

For an availability date, `src/domain/availability-resolver.ts` requires at most one matching harvest season. An explicitly supplied season must match that date. Ambiguous rows must fail rather than select arbitrarily; there is no fallback between seasonal and legacy availability rows. The public catalog, public checkout, and availability planning and apply use the same season resolution and exact row-selection rules: an overlapping-season date is ambiguous and unavailable (omitted from the catalog and rejected by checkout), a date covered by one season uses only that season's availability row, and a date not covered by a season uses only the legacy row with no `seasonId`, with no cross-fallback. A covering season without a seasonal row therefore makes the date unavailable rather than advertising legacy capacity. The public catalog omits ambiguous overlapping-season dates, seasonal rows without a covering season, legacy rows masked by a covering season, and dates with no applicable row instead of failing the catalog or displaying unusable capacity; the product/package remains present without availability dates. Keep these rules centralized in the resolver and the calculations in `src/domain/availability.ts` and `src/domain/capacity.ts`.

Shop settings saves (`PUT /api/admin/shop-settings`) change only the fields in the request. Clients send the values they loaded for those fields in `expected`; the update applies only while every expected field still holds that value (a missing text value counts as `""`) and otherwise returns `STALE_VERSION`. The Settings workspace saves one section's changed fields at a time, so identity, page visibility, same-day cutoff, and intake saves do not overwrite each other. The update and a `shop.settings_updated` audit entry (actor, before and after values of the fields that changed, and the caller's correlation ID when it sent a valid one) commit in one transaction; a save that changes nothing writes no entry, and a failed audit write rolls the change back.

Availability member updates require `expectedVersion` and one explicit `operation`. The server derives the next values from the versioned row inside the existing transaction and preserves fields outside that operation.

| Operation | Required permission | Owned fields |
| --- | --- | --- |
| `CAPACITY` | `availability.write` | `capacityMl`, with optional audit `source` |
| `SOLD_OUT` | `availability.sold_out` | `manualSoldOut`, its reason, and `acceptsOrders` as the inverse flag |
| `CUTOFF` | `availability.cutoff.override` | `cutoffOverride`, including explicit `null` to clear it |

Freeze and reopen both require sold-out permission. Freezing requires a reason; reopening clears it and requires remaining capacity. Capacity and cutoff edits preserve existing freezes. When a `CUTOFF` command changes `cutoffOverride`, the transaction atomically records an `availability.cutoff_override.updated` audit entry scoped to the shop and actor with `{ from, to }` details (preserving `null` distinctly); unchanged cutoff values do not emit an audit entry. Valid commands without their required permission return `403 FORBIDDEN`; legacy full-row updates, missing operations, and fields from multiple operations return `422 VALIDATION_ERROR`. Rejected writes leave the row, version, and audit unchanged.

Availability workspace queries accept 1–60 days (default 7) and real calendar dates; malformed values, out-of-range day counts, and ranges extending beyond `9999-12-31` return `422 VALIDATION_ERROR` rather than silently clamping or falling back. This intentionally rejects previously clamped day counts outside 1–60. The URL-state parser ignores invalid start dates.

Availability plan preview and apply require `availability.write`. An explicit `manualSoldOut` value, including `false`, additionally requires `availability.sold_out`. Omitting it preserves existing rows' sold-out state and reason; new rows default to not manually sold out. A reason without an explicit sold-out flag is invalid.

Plans preserve existing acceptance flags when `manualSoldOut` is omitted and always preserve existing cutoff flags. An explicit sold-out flag sets acceptance to its inverse, just like a member `SOLD_OUT` command. Explicit reopening requires planned capacity strictly above reserved volume; preview marks exhausted dates as blocked, and apply rechecks live reservations inside the transaction. All dates for one product apply atomically; a blocked date leaves every row, version, and audit unchanged.

Applying a plan requires the per-date row identity/version snapshot returned by preview, including explicit absence for rows to create. The apply transaction compares every reviewed precondition before changing rows; a changed, deleted, or newly created row returns `STALE_VERSION` and leaves the plan and audit unchanged. Existing conditional version updates still guard races during apply. New rows use the resolved seasonal context in their generated ID, so creating a seasonal row alongside an existing legacy row on the same date cannot collide with the legacy ID.

Multi-product batch apply through `POST /api/admin/availability/plan/batch` is one transaction across all products. Each item carries its own previewed row snapshot, and duplicate product IDs are rejected. If any product fails validation, authorization, live reservation checks, or expected-version checks, every product's rows, versions, and audits remain unchanged; an uncertain network/5xx response refreshes availability and requires the operator to review current state before retrying, while known 4xx failures leave nothing applied and stale snapshots require re-preview. The batch planner disables inputs while requests are in flight, scopes a selected season only to its owning product in preview and apply requests, and discards preview responses invalidated by input edits. Batch requests are bounded to 100 product plans, 366 dates/reviewed rows per plan, and 1000 planned rows total; generated date ranges have the same per-plan limit and are checked in the browser before rendering dates, while the API boundary and domain validate real calendar dates for standard and custom plans and iteration stops at the selected end date including `9999-12-31`; aggregate product and total-row limits are checked before any preview request, and oversized requests return `422 VALIDATION_ERROR` before any transaction. Batch apply requires `availability.write`, plus `availability.sold_out` when any item sets `manualSoldOut`. Preview remains read-only and per product. See [ADR-0005](../adr/0005-atomic-availability-plan-batches.md).

Evidence: `src/app/api/admin/availability/[id]/route.ts`, `src/app/api/admin/availability/plan/route.ts`, `src/app/api/admin/availability/plan/batch/route.ts`, `src/app/api/admin/availability/plan/schema.ts`, `src/app/admin/availability/planning/batch-planner-panel.tsx`, `src/app/admin/availability/planning/batch-plan-request.ts`, `src/app/admin/availability/planning/batch-plan-dates.ts`, `src/domain/availability.ts`, `src/domain/availability-plan-limits.ts`, `src/domain/admin-availability-actions.ts`, `tests/admin-availability-action-contract.test.ts`, `tests/availability-batch-plan-request.test.ts`, and `tests/availability-batch-plan-dates.test.ts`.

## Identity, reviews, and retention

Customer records can be normalized/matched by contact information and may enter `CONFLICT_REVIEW`. Every customer merge, whether requested through the standard customer update route or identity-resolution route, requires `customers.identity.resolve` and a nonblank operator reason; ordinary profile edits and notes remain under `customers.write`. The reason, actor, primary ID, and duplicate ID are recorded by the same shop-scoped transaction that reassigns orders and removes the duplicate. Both API and domain boundaries reject self-merges and blank reasons before transaction writes. The identity-resolution route additionally requires matching mobile numbers; the standard route does not impose that identity-specific check. `KEEP_SEPARATE` updates the match status without changing profile notes, and records its reason in the `customer.identity_kept_separate` audit event. A merge retains notes on the primary profile, with primary text first and duplicate text following under the `Merged Note` separator when both profiles have notes; the merge reason is stored in the `customer.merged` audit details. Marketing consent and contact-confirmation fields are auditable. Customer anonymization/retention operations are sensitive and must preserve legal/audit requirements. Every customer mutation that writes an audit entry (profile and note edits, consent changes, contact confirmation and renewal, retention hold creation and release, anonymization, merge, and `KEEP_SEPARATE`) runs the state change and its audit insert in one shop-scoped transaction, so an audit failure leaves the customer row unchanged.

Product gallery removal targets one shop-scoped media attachment, not the underlying asset ID. A product's primary attachment cannot be removed; a shared asset remains while any attachment references it, and its stored file is removed after its last attachment is deleted. Asset-level deletion is a separate operation and is blocked if any of the asset's attachments is primary.

Reviews retain `originalText` separately from public `displayText`; publication status, acknowledgement, verification type, moderation actor/time, and seller replies are separate facts. Never overwrite legal/audit text merely to change public presentation. Review edits cannot change `originalText`; the edit API rejects it with a field error, and staff change public wording through `displayText`. Review commands are authorized per operation before any write: featuring or unfeaturing requires `reviews.feature`, and every other moderation command (status, display text, verification, publication identity, linking, replies, and consent confirmation) requires `reviews.moderate`. A command that only features or unfeatures needs only `reviews.feature`. The Link Order / Identity action also searches orders and customers, so the Reviews workspace offers it only with `orders.read` and `customers.read` as well.

Every single-review mutation (manual creation, moderation including featuring, editing, publication identity changes, linking, seller replies, consent confirmation, and deletion) commits the review change, its audit entry, and any rating rollup recalculation in one shop-scoped transaction; a failed audit or rollup write leaves the review, audit log, and rollup unchanged. Bulk moderation runs every review in one transaction. Every review read, update, delete, and readback inside these commands matches the review ID together with the current shop ID, so a review from another shop is reported as not found and never changed.

Public rating summaries count only approved reviews. With no approved reviews, the rollup has a zero count and zero average, and the storefront shows a localized empty state without a score or filled stars.

## Notifications

Notification events are shared and retained independently of linked orders; read state is personal and stored in `notification_reads` by shop, notification, and authenticated staff user. Admin inboxes, unread counts, navigation alerts, dashboard counts, and bulk actions must all use the current user's read rows. The legacy `notifications.readAt` column is retained for compatibility/history and does not determine any user's state. Migration 0045 intentionally creates no personal read rows: legacy shared reads are not attributed to every user, so all notifications begin unread for each user after rollout.

For users with `orders.read`, a notification whose linked order is no longer present in the active shop remains in All history, but is excluded from Unread/Read views, active unread counts, Recent unread, and bulk mark-read actions. The inbox presents it as historical and offers no read-state or related-order action. When the actor lacks `orders.read`, linked-order availability remains unknown and must not be resolved or exposed.

Single-notification read-state changes read the shop-scoped event and current user's read row, mutate only that user's row, and insert the audit entry in one transaction; an audit failure rolls back the personal state change, and audit before/after values come from the transaction's current row. Marking an item already in the requested state is a no-op that preserves its personal `readAt` and writes no audit entry. A concurrent state change that invalidates the expected precondition returns `409 CONFLICT` and writes no audit entry. Bulk mark-read selects matching unread events for the current user, inserts only that user's rows, and writes its summary audit in the same transaction; no matching rows is a zero-count no-op without an audit.

Notification search matches literal substrings in title and body, treating `%`, `_`, and `\` as ordinary characters for both list reads and filtered bulk actions. List reads and filtered bulk actions share filter normalization and validation: category and search text are trimmed, empty values and category `ALL` mean no filter, state/severity are case-normalized, and category or search values over 80 or 120 characters are rejected with `422 VALIDATION_ERROR` rather than truncated. The inbox search input enforces the same 120-character limit.

The admin notifications inbox tracks read-state actions per notification, applies optimistic counter deltas only for real state transitions, reconciles the item from the mutation response, and reverts only the failed item on failure. After pending read-state actions settle, the workspace performs an authoritative refresh of the current filters and page so counts and list membership reflect persisted state; a newer mutation invalidates an in-flight refresh result. Notification list reads clamp a page beyond the last matching page to the last valid page (page one when no rows match) and return that corrected page; the workspace adopts the returned page for its URL, refresh target, and selection so a mutation that removes the final item from a page shows the remaining matching results.

## Authorization and audit

`ADMIN` always receives the full permission catalogue, ignores stored overrides, and cannot receive permission overrides or resets. Other roles, including `MANAGER`, use role defaults plus explicit grants and revocations from `user_permissions`. Revocations win when legacy aliases and canonical rows conflict. Authorization and user access read models share `resolveUserPermissions` in `src/lib/permissions.ts`. The Users & permissions editor builds its groups from `PERMISSIONS`, and `PERMISSION_LABELS` and `PERMISSION_GROUP` are typed over every permission, so a permission the server accepts can always be shown and granted (#604 B2). High-risk operations and user changes must retain existing permission and audit paths. A navigation item being hidden is not authorization. Links follow the same rule in reverse: a link to another admin page shows only when the user can open it (#604). `adminModuleAccess` in `src/app/admin/portal-auth.ts` reports which modules a user can open from the navigation permissions, and `canOpenAdminHref` hides Reports drill-downs and Audit jump links to the rest. Reports opens with any one report permission. Manual order entry (`orders.create`) has its own navigation item and keeps users without `orders.read` on the form after saving. The Users permission matrix needs `shop_permissions.read`, which `shop_permissions.assign` includes. Every entry in `PERMISSIONS` is checked by some code; names nothing checks yet stay in `COMING_SOON_PERMISSIONS`, out of the editor (#603).

Role defaults (#603, kept in `defaultPermissionsForRole`): STAFF handle orders, pickup, delivery, payments, and sold-out locks (`availability.sold_out`). They don't get refunds, item prices, capacity planning (`availability.write`), review moderation, or exports. CONTENT_CREATOR read the catalog (`catalog.product.read`), edit product copy (`catalog.product.copy`), manage the storefront theme (`theme.manage`), and keep media and reviews. The media gallery (`/admin/media`, `media.read`) and the theme manager (`/admin/theme`, `theme.manage`) have their own pages and navigation items, so neither needs `settings.read`; `GET /api/admin/storefront-theme` accepts `settings.read` or `theme.manage`. MANAGER has everything except `orders.delete` and `audit.export`, and ADMIN has everything. Defaults are not stored, so a change reaches existing users at once; their explicit grants and revocations stay.

Product copy (names and descriptions) needs `catalog.product.copy`; codes, slugs, sales dates, and visibility need `catalog.product.write`. `updateProduct` compares the normalized input with the stored product and refuses `403 FORBIDDEN` for any changed field outside the caller's permissions, so the product editors send unchanged values for the fields they lock.

Only `ADMIN` may create a user with role `ADMIN` or `MANAGER`, or change another user's role to either privileged role. Delegated `shop_users.manage` access permits assigning `STAFF` and `CONTENT_CREATOR` within the existing target hierarchy; it does not grant authority to assign privileged roles. The same domain guard applies to creation and both role-update commands, regardless of UI controls.

The target hierarchy for user changes: only `ADMIN` may change an `ADMIN`'s profile, role, status, or password, and a `MANAGER` may not change another `MANAGER`'s. Nobody changes their own role, suspends themselves, or resets their own password here; editing your own display name is allowed. `userTargetActions` in `src/domain/user-target-rules.ts` states these rules for the Users workspace, which hides actions the server would refuse; `src/domain/admin-user-actions.ts` still enforces them, and `tests/user-target-rules.test.ts` keeps the two in agreement.

Creation and permission resets derive defaults from the role without storing inherited grant rows. Permission edits store only deviations from the current role; restoring a default removes its override, including legacy aliases. A role change preserves deliberate overrides and removes inherited rows only when a shop/user-scoped creation or reset audit proves the same timestamp, role default, and granted value. A matching explicit permission audit takes precedence over default evidence.

Rows without conclusive provenance block either role-update command with `409 PERMISSION_REVIEW_REQUIRED`. Its `detail` contains `fromRole` and the uncertain rows (`id`, `permission`, `granted`, `updatedAt`). Only ADMIN may retry with that exact `permissionReview` snapshot to authorize retaining them. A changed snapshot requires fresh review. Alternatively, cancel and remove/reset overrides before retrying. The role-change transaction records the confirmed snapshot and removed inherited permissions, changes the role, and revokes sessions together; an audit failure rolls everything back. This is lazy reconciliation during role changes, with no blanket historical-row backfill or schema migration.

The Security and audit workspace classifies each entry's risk by its exact action name through the `AUDIT_ACTION_SEVERITY` registry in `src/domain/audit.ts`; unlisted actions are `STANDARD`. `HIGH` covers user creation, activation and suspension, role, permission, and credential changes, irreversible deletions, anonymization, auth cutover operations, and exports. `MEDIUM` covers pricing, refund, delivery-fee, archive, sold-out, merge, and review-rejection edits. The registry keeps legacy aliases for historical action names. A new audit writer for a sensitive action must add its exact name to the registry; list filters, risk badges, seven-day metrics, and exports all use the same classification. CSV exports quote every cell through `csvTextCell` (`src/lib/csv-text-cell.ts`), the same helper the order export uses: quotes are doubled, and a cell that starts with `=`, `+`, `-`, or `@` (after leading whitespace) gets a leading `'` so spreadsheets treat it as text. Stored audit rows and the JSON export keep the original values. The list (`GET /api/admin/audit`) and export (`GET /api/admin/audit/export`) routes parse their query through `src/domain/audit-query.ts`: `severity`, `category`, `dateRange`, and export `format` (`csv` or `json`) must be supported values, `page` an integer from 1 to 10,000, and `limit` an integer from 1 to 100; anything else returns `422 VALIDATION_ERROR` with field errors. `q` is the search parameter and `search` its legacy alias. The workspace URL state ignores unsupported values and falls back to its defaults. The list filters, counts, and paginates in the database, newest first with the entry ID as tie-breaker, and loads user, order, customer, and product names only for the returned page; seven-day metrics come from one aggregate query. Audit writers record the actor as a user ID, a user email, or a reserved name such as `system`. The list resolves ID and email actors (case-insensitive) to the current user in the same shop for display name and email, and keeps the recorded actor unchanged; reserved names and actors with no current user keep their fallback labels. Exports include every matching entry with no row limit: `exportAuditEntries` reads newest first in batches of 500 using a `(createdAt, id)` cursor, and the route streams each batch as it is read. Entries written during an export sort ahead of the cursor and are left out, so no entry is skipped or repeated. The route reads the first batch before it responds, so a query failure at the start returns the standard JSON error; a failure later aborts the download instead of producing a silently shortened file. Search matches a case-insensitive substring of the actor, action, entity, and details text, with `%` and `_` treated literally; SQLite folds case for ASCII letters only.

Evidence: `src/domain/order-input.ts`, `src/domain/orders.ts`, `src/domain/order-transitions.ts`, `src/domain/availability-resolver.ts`, `src/domain/availability.ts`, `src/domain/capacity.ts`, `src/domain/customers.ts`, `src/domain/reviews.ts`, `src/domain/access.ts`, `src/lib/permissions.ts`, `src/db/schema.ts`, and matching tests.

### Customer profile defaults and order identity

Order intake evaluates all matching identifiers within the shop. Phone and email
are normalized. Numeric Facebook account IDs in Facebook profile URLs can
match automatically and earn identity claims. Names, Facebook display names, and usernames are staff
suggestions. An exact weak Facebook match requires review when no strong identifier is supplied.

A public order or a new manual order with unresolved identity keeps its submitted
snapshot and capacity reservation, with a null customer link and a pending
identity review. Staff must resolve the link before confirmation. While the
review is pending, `getLegalOrderTransitions` leaves out Confirm, so no admin
surface offers it, and users without `customers.identity.resolve` see that a
manager must resolve the link (#604 A2). A request to
create an already-confirmed manual order or completed historical order with
ambiguous identity returns `CUSTOMER_IDENTITY_AMBIGUOUS`. Historical entry has no
review step, so staff with `customers.identity.resolve` settle the conflict by
choosing one of the profiles the details matched, including a sole matched
profile whose other saved details differ, such as a known phone with a new email.
Choosing a profile in historical entry links the order only; the form keeps the
contact details written on the record. A profile outside those matches
is refused, and a single clear match cannot be overridden; staff choose that
profile or correct the details. The historical reason is required,
the order audit records the chosen profile and the candidates, and no profile
changes. Without that permission or without a chosen profile, the request is
refused. A merge without both reviewed profile versions returns
`VALIDATION_ERROR`; a changed version returns `STALE_VERSION`. The resolution action
requires `customers.identity.resolve`, an order version, and a reason. It changes
the link and records an audit event without rewriting the snapshot or profiles.
Public receipts omit match and review information.

Saved addresses, fulfillment preferences, and language are customer defaults.
Staff may explicitly save replacement defaults against the selected profile
version. Automatic enrichment of an existing profile also requires
`customers.write`. Address components are initialized together only when the
saved address is empty. Order intake requires a complete address for explicit
replacement. Anonymous checkout can initialize a new profile and record its
opt-in. A matching existing profile stays read-only during anonymous checkout
and historical entry. The selected order fulfillment method controls
pricing and capacity. Profile PATCH preserves omitted fields, treats blank
address strings as no change, and uses null to clear defaults. Profile and
consent changes and their audits commit together. Staff consent changes require
the current consent version and return `STALE_CONSENT` on a mismatch. A
transition records its source and actor. Staff consent changes require `customers.consent.write`. Explicit default saves through manual orders require `customers.write`. Repeating the current consent decision
preserves the original consent metadata. Direct creation returns
`CUSTOMER_ALREADY_EXISTS` for an unambiguous match.

Merges keep the primary defaults and consent and require explicit confirmation
when saved values conflict and verify both customer versions inside the merge transaction. The audit identifies the precedence, fields under
review, and retained consent status. Anonymization clears the saved address,
preferences, identity claims, and candidate references to the customer in
reviews. Order snapshots remain subject to order retention policy.

#### Existing customer profile policy

| Workflow | Can create a profile | Can change an existing profile |
| --- | --- | --- |
| Anonymous checkout | Yes | No. Matching contact details establish an internal order link only. |
| Staff order creation | Yes | With customer-write permission and version checks for explicit default replacement. |
| Historical order entry | Yes | No. Historical contact information stays in the order snapshot. |
| Customer management | Yes | With the relevant profile or consent permission. |

Verified customer self-service is a future capability. A customer who orders
after anonymization receives a new profile. Staff selection and order-review
resolution reject anonymized profiles. Direct profile creation supports a partial
address. Order intake requires a complete address for explicit replacement.

Every customer profile or note edit requires the current customer version.
The dedicated note action uses the same transaction as ordinary profile edits,
increments the version, and rolls back on audit failure. General audit records
store the names of fields whose stored values changed, actor, timestamp, and
customer reference. Resubmitting an unchanged value does not list it. New note
updates keep the full note only on the customer record. Full note history is a
separate future capability requiring its own access and retention policy.

Customer merges reassign associated reviews in the merge transaction, preserving
review content, moderation, seller replies, buyer verification, and order links.
The duplicate's identity claims move to the primary in the same transaction, so
an identifier that matched the duplicate keeps resolving to the surviving
customer instead of creating a new profile; the merge audit records how many
claims moved.
Review identity linking and review editing share one association rule. Both
reject an order or customer that does not resolve in the current shop. They
reject an anonymized customer, whether staff select it or it comes from a newly
linked order, and reject a customer and order that belong to different profiles.
While an order's customer identity review is pending, neither side of a review's
link to that order may change; the request returns `CUSTOMER_IDENTITY_PENDING`
until staff resolve the order. Unrelated edits keep an existing link. Linking a
new order without choosing a customer adopts the order's customer. Linking and
editing change only the review and never copy review contact data onto a
customer profile.

Buyer verification follows one rule in manual creation, editing, moderation, and
linking. Marking a review as a verified buyer requires a linked order or customer
as evidence; otherwise the command returns `VALIDATION_ERROR` with the field error
`verifiedBuyer: EVIDENCE_REQUIRED` and changes nothing. A verified review with an
order is `DIGITAL_ORDER`. A verified review with a customer but no order keeps an
earlier `HISTORICAL_MATCH` or `STAFF_MANUAL` basis for the same customer and
otherwise becomes `STAFF_MANUAL`. An unverified review is `UNVERIFIED`, including
after moderation turns verification off. A review verified without any link before
this rule keeps that state through unrelated changes. Removing an order
removes its fulfillment date. A review edit that also changes publication
identity commits the identity, consent, moderation status, content, association,
audits, and rating rollup in one transaction; any rejection leaves all of them
unchanged. Reviews identity integration is tracked separately in issue #519, related to #383.
