---
last_updated: 2026-12-18
document_type: reference
---

# Engineering standards

Use these standards for implementation and review. Follow the linked runbooks for state-changing database and deployment procedures.

## API and error contracts

Use `DomainError` for expected domain failures and `fromZodError` for schema failures. Route handlers should return `success(data, status)` or `failure(error, request)` from `src/app/api/response.ts`; preserve error code, HTTP status, field errors, and correlation ID. Do not leak stack traces or secrets to clients.

Admin routes must authenticate and enforce the required permission on the server. Routes about the signed-in user's own account, such as `GET`/`PATCH /api/admin/profile`, use `authenticatedOnly: true` in `executeAdminRoute`: they still require an active session in this shop but no permission (#604 A1). Parse JSON/query/path inputs at the boundary. Keep route handlers thin and put reusable behavior in `src/domain`.

Order batch mutation requests must be fully validated before processing: require 1–100 unique, nonempty string IDs and reject unknown fields. These batches are intentionally non-atomic because each order action retains its own transaction. Return one ordered outcome per input ID and aggregate counts; continue after expected item-level business rejections, stop after an unexpected/systemic failure, and mark remaining items `not_processed`. Keep failure details stable and avoid exposing domain messages or cross-shop existence. The admin client clears only successful/no-op selections, retains skipped/failed/unprocessed selections, and refreshes only when an order changed.

Multi-product availability plan batches are different: they require one reviewed row snapshot per product and apply all products in one transaction, so any failure leaves every row, version, and audit unchanged (ADR-0005).

## Database and migrations

`src/db/schema.ts` is the Drizzle schema source of truth; `drizzle/` contains applied migrations. Add a new migration for schema changes and review generated SQL. Keep all queries shop-scoped. Use transactions for coupled effects and conditional updates for optimistic concurrency. Tests must create disposable `file:` databases rather than using shared or production data.

Follow [Run database migrations safely](database-migrations.md) for generation, full-chain validation, production preflight, backup, application, verification, and recovery. Use the [CI/CD process](ci-cd.md) to determine whether a merged release needs that migration stage. A Vercel application rollback never reverses a Turso migration.

## Frontend and localization

Follow existing App Router server/client boundaries and feature workspace patterns. Use explicit `fi`/`en` routing, shared formatters, accessible native controls, and the design contract in `DESIGN.md`. Preserve URL state contracts and stable persisted status codes; translate labels at presentation time.

Admin pages treat missing permissions the same way (#455). Hide actions the user can't use: buttons, menu items, and links that start an operation. Don't render them disabled, and don't explain them only in a `title` tooltip, which touch and keyboard users never see. Keep forms visible but read-only, with one `AdminViewOnlyNotice` at the top naming the missing permission through `permissionLabel`. When a user can do their part of a task but a step depends on someone else's permission, show a short explanation in place of the button, as order detail does for a pending delivery fee. If hiding actions leaves a section or toolbar empty, hide it too. The server still enforces every permission; this rule only covers what the UI shows.

The users directory uses server pagination in both roster views. Its URL owns `q`, `role`, `page`, and `pageSize`; the UI defaults to 20 rows and resets the page when filters or page size change. Legacy `limit` links normalize to `pageSize`.

The API clamps pages to the filtered range and orders equal display names by user ID. Render returned rows directly, use the server total for pagination, and label page-local role and override counts accordingly.

## Testing

Add focused regression coverage first, then use `npm run verify:quick`, `npm run verify`, or `npm run verify:release -- <base-ref>` according to risk. The authoritative suite map and known gaps are in [Testing architecture](testing.md). [TODO] Confirm whether Storybook stories should become a required release check.

## Security and operations

Environment parsing is centralized in `src/lib/env.ts`; `.env.example` is the checked-in variable inventory. Production preflight rejects local databases and requires remote Turso credentials, `BETTER_AUTH_SECRET` (>= 32 chars), and canonical `BETTER_AUTH_URL`, but it does not validate Blob credentials. Never commit `.env*`, local databases, build output, credentials, or generated runtime artifacts. Media operations use the abstraction in `src/lib/media-storage.ts` and must remain permission-protected; local mode is for development, while Vercel production requires Blob mode and credentials. Logging currently uses console records for API failures and admin timing; [TODO] no centralized log/alert retention or redaction policy was found.

Follow [Deploy to production with Vercel and Turso CLI](production-deployment.md) and the [proposed Turso backup/restore policy](backup-restore-policy.md). Production state changes require explicit authorization and independent verification of account, project, database, environment, and rollback compatibility.

Evidence: `src/app/api/response.ts`, `src/app/api/admin/module.ts`, `src/app/api/admin/orders/batch-archive/route.ts`, `src/app/api/admin/orders/batch-delete/route.ts`, `src/domain/admin-order-batch.ts`, `src/domain/errors.ts`, `src/db/client.ts`, `src/db/schema.ts`, `drizzle/`, `vitest.config.ts`, `src/lib/env.ts`, `.env.example`, `scripts/preflight.ts`, `scripts/migrate.ts`, `scripts/release.ts`, `scripts/seed.ts`, `package.json`.
