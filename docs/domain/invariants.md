---
last_updated: 2026-12-17
document_type: reference
---

# Domain rules and invariants

This current-state reference identifies business facts maintainers must preserve. Executable domain code and tests remain the implementation evidence. Use [Current product scope](current-product-scope.md) to distinguish shipped, partial, deferred, and unknown capabilities before treating a request as an existing contract.

## Shop isolation and units

Every read/write must be scoped to `env().SHOP_ID`; action contexts additionally assert actor/shop consistency. Money is integer cents; volume and capacity are integer millilitres. Dates are business dates interpreted using the configured shop timezone, not the browser timezone.

## Orders and capacity

- Public order input is normalized and validated before persistence (`src/domain/order-input.ts`).
- Order creation, edits, status transitions, payment, refunds, deletion, and capacity changes use database transactions in `src/domain/orders.ts` and related admin actions.
- Capacity is reserved/released in millilitres and guarded by availability flags, remaining capacity, and conditional updates. A failed conditional update is a conflict, not a reason to retry blindly.
- An order's stored season ID identifies its reservation context. A null ID identifies legacy availability, even if a season is later added for the date. Cancellation, deletion, and order edits release capacity from that original context. Metadata edits preserve it. Order edit previews report target capacity after releasing the original reservation. Only edits using the same availability row can reuse that volume. A missing or insufficient original reservation blocks a capacity change.
- Mutable order operations use `orders.version`/`expectedVersion`; stale writes return `STALE_VERSION`.
- Idempotency keys are shop-scoped and must not cause duplicate order/capacity effects. [TODO] Document exact idempotency retention/cleanup; it is not established by inspected implementation.
- Lifecycle transitions are centralized in `src/domain/order-transitions.ts`; fulfillment method and unresolved delivery fees constrain legal transitions.
- Completed/closed order statuses (`PICKED_UP`, `DELIVERED`, `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW`, `CUSTOMER_DECLINED`, `REFUNDED`) lock core items, quantity, date, method, and pricing across order edit, dedicated pricing, and delivery-fee mutations; rejected writes return `ORDER_LOCKED` and leave price, version, and audit unchanged. Metadata edits remain allowed, while payment, refund, note, archive, and delivery-exception workflows remain separate audited operations.
- Paid orders cannot be deleted; refunds cannot exceed paid amounts; delivery orders require a resolved delivery fee before applicable handover states.
- Dashboard attention and the navigation shortcut count non-archived orders across all fulfillment dates, matching the unfiltered Needs attention queue. The navigation and Orders quick counts aggregate in SQL and match `getOrderTriageReasons` with the Orders payment summary, including pending totals.
- Navigation and API-backed queue counts distinguish loading and unavailable states from a verified zero. Queue counts never fall back to filtered or paginated rows. Successful order mutations refresh counts independently of follow-up reads; successful dashboard, queue, and order-detail reloads also refresh navigation.

## Availability and catalog

Products/packages/availability are shop-scoped. Each product's default package must remain active and cannot be deactivated or deleted until another active package is explicitly made default; deleting a package referenced by an order is blocked. Product reorder commands move one product position in the complete shop-scoped storefront order, independent of the current search, filter, or page; the UI refreshes its current read model after a command so failed or uncertain requests do not leave optimistic ordering behind. Product-season member operations are scoped by shop, product, and season together; a season ID from another product must not be mutable through the product's route. Catalog mutation audits preserve the authenticated actor and commit atomically with their product/package changes. Public catalog visibility depends on active product/package, homepage/reserve flags, seasonal dates, availability, and same-day cutoff behavior. `manualSoldOut`, `acceptsOrders`, capacity, and cutoff overrides jointly determine whether an availability row accepts orders.

Products workspace status counters are shop-wide aggregates, independent of the current search, status filter, and pagination. In-season, upcoming, and archived counts use the shop's configured timezone; loading or unavailable counts must not be presented as zero.

Product availability-window edits atomically update the product, dependent availability state, and audit entry. They cannot exclude active orders or reserved availability; reservations are guarded again when out-of-window rows are closed. Expanding a window reopens only rows marked as closed by a previous window contraction, preserving staff closures; affected availability row versions advance with those changes. Season create/update/delete operations synchronize the product's legacy window under this same policy, and commit the season, product, availability, and season-audit changes in one transaction. Synchronization chooses the first `ACTIVE` season, otherwise a date-matched season, otherwise the season with the latest start date; when no season remains, it leaves the existing product window unchanged.

Deleting a harvest season removes its unreserved availability rows atomically. Orders and reserved availability retain their season context and block deletion; they must not be detached or silently discarded.

For today's date, the public catalog and order intake both apply the shop's same-day cutoff. An explicit `OPEN` override bypasses that cutoff; a null or `CLOSED` override follows it. `OPEN` does not bypass a closed date, manual sold-out state, or capacity reservation checks. Future dates do not use today's cutoff.

For an availability date, `src/domain/availability-resolver.ts` requires at most one matching harvest season. An explicitly supplied season must match that date. Ambiguous rows must fail rather than select arbitrarily; there is no fallback between seasonal and legacy availability rows. The public catalog, public checkout, and availability planning and apply use the same season resolution and exact row-selection rules: an overlapping-season date is ambiguous and unavailable (omitted from the catalog and rejected by checkout), a date covered by one season uses only that season's availability row, and a date not covered by a season uses only the legacy row with no `seasonId`, with no cross-fallback. A covering season without a seasonal row therefore makes the date unavailable rather than advertising legacy capacity. The public catalog omits ambiguous overlapping-season dates, seasonal rows without a covering season, legacy rows masked by a covering season, and dates with no applicable row instead of failing the catalog or displaying unusable capacity; the product/package remains present without availability dates. Keep these rules centralized in the resolver and the calculations in `src/domain/availability.ts` and `src/domain/capacity.ts`.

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

Customer records can be normalized/matched by contact information and may enter `CONFLICT_REVIEW`. Customer merges require distinct shop-scoped customer IDs; self-merges return `422 VALIDATION_ERROR` at both the API and domain boundaries before transaction writes. Marketing consent and contact-confirmation fields are auditable. Customer anonymization/retention operations are sensitive and must preserve legal/audit requirements.

Product gallery removal targets one shop-scoped media attachment, not the underlying asset ID. A product's primary attachment cannot be removed; a shared asset remains while any attachment references it, and its stored file is removed after its last attachment is deleted. Asset-level deletion is a separate operation and is blocked if any of the asset's attachments is primary.

Reviews retain `originalText` separately from public `displayText`; publication status, acknowledgement, verification type, moderation actor/time, and seller replies are separate facts. Never overwrite legal/audit text merely to change public presentation.

Public rating summaries count only approved reviews. With no approved reviews, the rollup has a zero count and zero average, and the storefront shows a localized empty state without a score or filled stars.

## Notifications

Notification events are shared and retained independently of linked orders; read state is personal and stored in `notification_reads` by shop, notification, and authenticated staff user. Admin inboxes, unread counts, navigation alerts, dashboard counts, and bulk actions must all use the current user's read rows. The legacy `notifications.readAt` column is retained for compatibility/history and does not determine any user's state. Migration 0045 intentionally creates no personal read rows: legacy shared reads are not attributed to every user, so all notifications begin unread for each user after rollout.

For users with `orders.read`, a notification whose linked order is no longer present in the active shop remains in All history, but is excluded from Unread/Read views, active unread counts, Recent unread, and bulk mark-read actions. The inbox presents it as historical and offers no read-state or related-order action. When the actor lacks `orders.read`, linked-order availability remains unknown and must not be resolved or exposed.

Single-notification read-state changes read the shop-scoped event and current user's read row, mutate only that user's row, and insert the audit entry in one transaction; an audit failure rolls back the personal state change, and audit before/after values come from the transaction's current row. Marking an item already in the requested state is a no-op that preserves its personal `readAt` and writes no audit entry. A concurrent state change that invalidates the expected precondition returns `409 CONFLICT` and writes no audit entry. Bulk mark-read selects matching unread events for the current user, inserts only that user's rows, and writes its summary audit in the same transaction; no matching rows is a zero-count no-op without an audit.

Notification search matches literal substrings in title and body, treating `%`, `_`, and `\` as ordinary characters for both list reads and filtered bulk actions. List reads and filtered bulk actions share filter normalization and validation: category and search text are trimmed, empty values and category `ALL` mean no filter, state/severity are case-normalized, and category or search values over 80 or 120 characters are rejected with `422 VALIDATION_ERROR` rather than truncated. The inbox search input enforces the same 120-character limit.

The admin notifications inbox tracks read-state actions per notification, applies optimistic counter deltas only for real state transitions, reconciles the item from the mutation response, and reverts only the failed item on failure. After pending read-state actions settle, the workspace performs an authoritative refresh of the current filters and page so counts and list membership reflect persisted state; a newer mutation invalidates an in-flight refresh result. Notification list reads clamp a page beyond the last matching page to the last valid page (page one when no rows match) and return that corrected page; the workspace adopts the returned page for its URL, refresh target, and selection so a mutation that removes the final item from a page shows the remaining matching results.

## Authorization and audit

`ADMIN` and `MANAGER` currently receive broad permission behavior in `src/domain/access.ts`; other roles use explicit grants from `user_permissions` plus defaults in `src/lib/permissions.ts`. High-risk operations and user changes must retain existing permission and audit paths. A navigation item being hidden is not authorization.

Evidence: `src/domain/order-input.ts`, `src/domain/orders.ts`, `src/domain/order-transitions.ts`, `src/domain/availability-resolver.ts`, `src/domain/availability.ts`, `src/domain/capacity.ts`, `src/domain/customers.ts`, `src/domain/reviews.ts`, `src/domain/access.ts`, `src/lib/permissions.ts`, `src/db/schema.ts`, and matching tests.
