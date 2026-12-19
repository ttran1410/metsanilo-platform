---
last_updated: 2026-12-15
document_type: explanation
---

# System architecture

This is the canonical evidence-based architecture overview. Use the focused integration reference and engineering runbooks for detail.

## Product and runtime

Metsänilo is a seasonal berry storefront and fulfillment system for a single configured shop. Customers browse localized catalog data, reserve package quantities for a fulfillment date, and submit pickup or delivery orders. Staff operate orders, availability/capacity, products, customers, reviews, media, settings, reports, notifications, and users/permissions through `/admin`.

The application is a single Next.js 16 App Router project using React 19 and TypeScript. Public routes are under `src/app/[locale]` for `fi` and `en`; admin pages are under `src/app/admin`; HTTP handlers are under `src/app/api`. `src/proxy.ts` adds storefront locale headers and performs an early admin/API session gate.

## Layers and dependency direction

```text
Next pages/components and route handlers (src/app)
        ↓ compose
Domain actions/read models and policy (src/domain)
        ↓ use
Database client/schema (src/db) + runtime helpers (src/lib)
        ↓ persist/read
Turso/libSQL; local filesystem (development) or Vercel Blob (production) for media
```

`src/app` may compose domain and library modules. Domain code must not depend on React or browser state. Route handlers must not reproduce domain transactions. `src/db` exposes schema/client infrastructure, not product workflows.

## Representative public order path

```text
POST /api/public/orders
  → parse JSON and validate/normalize with orderInputSchema
  → createOrder in src/domain/orders.ts
  → one database transaction
     → idempotency lookup
     → product/package/availability checks
     → conditional capacity reservation
     → customer match/create
     → order snapshots, audit entry, and notification/outbox work
  → success/failure response with correlation ID
```

This path is capacity-sensitive and idempotent. A fix belongs in the owning validator, resolver, or transaction rather than in UI-only checks.

## Representative admin command path

```text
Admin component
  → /api/admin/... route
  → executeAdmin
     → authenticate current user
     → verify shop membership and permission
     → parse boundary input
     → call typed action with actor/shop context
  → domain transaction or read model
  → success/failure response
```

Order status transitions use `POST /api/admin/orders/{id}/status` and require the order version observed by the caller as a positive `expectedVersion`; stale writes return a conflict. The order detail `PATCH /api/admin/orders/{id}` route is for order edits, not status transitions.

`src/proxy.ts` rejects obvious unauthenticated traffic early; it is not the authorization boundary.

## Frontend architecture and state

The storefront is server-rendered through localized App Router pages, with client components for forms, galleries, review flows, navigation, and validation. Admin pages compose module/workspace components. Larger admin areas use query loaders/controllers, URL-state modules, action controllers, dialogs/drawers, and workspace views; examples include `src/app/admin/orders`, `availability`, `customers`, and `products`.

Admin navigation is permission-aware, but server authorization remains authoritative. URL state and list-query parsing are explicit in `src/lib/admin-list-query.ts` and feature `url-state.ts` modules. No global client state library is evidenced in `package.json`; local React state, URL state, server queries, feature controllers, and small feature/request caches are the current patterns. Preserve feature locality before considering repository-wide client state.

Settings (`/admin/settings`) requires `settings.read`, and each section follows the permissions of the API it calls rather than one general Settings capability. Fulfillment hubs need `settings.fulfillment.read` to load and `settings.fulfillment.manage` to change; order channels need `settings.sources.read` and `settings.sources.manage`; brand and storefront imagery needs `media.read` to list and `media.write` to upload or remove. A section the user cannot read is not requested and shows a permission notice instead of its controls.

Shop-level settings are one resource, `/api/admin/shop-settings`: `GET` needs `settings.read` and `PUT` needs `settings.operational`. Its fields form four sections that the Settings workspace saves separately: identity and contact (`nameFi`, `nameEn`, `businessName`, `businessId`, `phone`, `email`, `hours`), storefront page visibility (`howItWorksVisible`, `aboutUsVisible`, `reviewsVisible`), same-day cutoff (`sameDayCutoffEnabled`, `sameDayCutoffTime`), and public intake (`active`). Save rules are in [domain invariants](../domain/invariants.md). `/api/admin/contact` is a deprecated alias with the same contract that adds `Deprecation` and successor `Link` headers; remove it once no client calls it.

The admin order list accepts `FULFILLED` as a read-only status-filter alias for `PICKED_UP` and `DELIVERED`, and `READY_STAGE` for `READY` and `OUT_FOR_DELIVERY`; all other status values remain exact filters. The domain applies these predicates before both SQL pagination and the filtered-list total, and the same membership applies to triage/unpaid lists. These aliases do not change persisted statuses or order transitions; quick-view badge counts from `/api/admin/orders/counts` remain independent of the selected list filter.

Paged Orders requests use a validated sort field and direction and apply ordering before pagination. The default is `fulfillment DESC`, with missing fulfillment dates last and equal dates broken by `createdAt DESC`, Finnish customer name (case-insensitive, accent-distinct), configured order-source rank, then `id ASC`. Unknown source keys sort after configured sources and then by key. Customer names use Finnish (`fi-FI`) ordering that ignores case but distinguishes accents; references use the same collation with numeric-aware comparison. These collation-based sorts and fulfillment sorting compare all matching rows on the server before slicing because SQLite's default collation does not express the full tie-break policy. `TRIAGE` keeps urgency primary and uses the selected column to break ties; `UNPAID` follows the selected sort. Sort state is not persisted in URL or browser storage and resets to the default on reload or browser history navigation into Orders.

Admin command search requests a fresh, shop-scoped order search through `/api/admin/orders/command-search`. The route enforces `orders.read` and returns at most ten minimal order records; the client cancels superseded requests and refreshes after order mutation events.

## Backend and data flow

`src/db/client.ts` creates a typed Drizzle database over `@libsql/client`, cached per process. `src/db/schema.ts` defines SQLite tables and relations. `src/domain` contains catalog, availability, orders, customers, reviews, users/access, settings, reporting, notifications, themes, audit, and operational actions.

Public order creation is validated by `src/domain/order-input.ts`, resolves the matching harvest season and availability row through `src/domain/availability-resolver.ts`, resolves catalog/payment/location data, and reserves capacity inside a transaction in `src/domain/orders.ts`. The resolver accepts an exact season row and can fall back to one unambiguous legacy row without a season ID. Admin changes use action contexts and expected versions where concurrent edits matter. `src/app/api/response.ts` converts errors into stable JSON responses and emits a correlation ID.

## Runtime integrations and processes

Turso/libSQL is the primary relational store. Better Auth is the sole authentication provider; `users` owns shop membership and RBAC, and the retired legacy auth endpoints have been removed. `src/lib/media-storage.ts` selects local filesystem storage outside production and Vercel Blob in production unless configured otherwise.

The repository has no separate worker service or queue consumer. The application no longer writes `outbox_jobs`: in-app notifications are stored directly in `notifications`, and nothing ever consumed the outbox copies. The table and any rows written before that change are retained, unused, for a future durable job queue such as media cleanup (#473). Time-based automation (moving today's confirmed orders to picking, and overdue and ready-review reminders) runs only when an operator with `orders.transition` clicks **Run automation** on the Dashboard; no scheduler, cron, or worker is configured. See [ADR-0006](../adr/0006-manual-time-based-automation.md). Migrations, seed, release, retention, and deployment run outside the web process.

The health endpoint validates runtime environment parsing and database connectivity. It does not validate migration level, Better Auth account mapping, Blob credentials, permissions, or order/capacity behavior.

See [External integrations](integrations.md) for configuration and reliability boundaries.

## Evidence

- `package.json`
- `.env.example`
- `src/app`
- `src/proxy.ts`
- `src/app/api/public/orders/route.ts`
- `src/app/api/admin/module.ts`
- `src/app/api/response.ts`
- `src/app/api/health/route.ts`
- `src/db/client.ts`
- `src/db/schema.ts`
- `src/domain/order-input.ts`
- `src/domain/orders.ts`
- `src/domain/availability-resolver.ts`
- `src/domain/access.ts`
- `src/domain/admin-media-actions.ts`
- `src/lib/media-storage.ts`

### Order identity review

Order intake and historical entry call the shared customer identity domain
service inside their order transaction. A shop-scoped unique key per normalized
identifier coordinates new writes. Matching also checks customer rows so
pre-existing duplicates remain visible to the matcher. The order identity
review table stores candidate profile references and review state. Submitted
identifiers stay in the order snapshot, with no second raw copy in the review
table. The staff order detail exposes pending review and an authorized link
action. Customer defaults and consent use separate versions for explicit edits
and remain independent of order snapshots.
