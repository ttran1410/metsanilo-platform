---
status: current
area: engineering
code:
  - eslint.config.mjs
  - src/app/api/response.ts
  - src/app/api/admin/module.ts
  - src/domain/errors.ts
  - src/lib/env.ts
  - src/lib/media-storage.ts
  - src/db/schema.ts
  - src/app/admin/shared/admin-response.ts
last_verified: 2027-01-01
---

# Engineering standards

Coding rules for review. The non-negotiable rules are in [AGENTS.md](../../AGENTS.md); area-specific behavior is in [docs/product/](../product/overview.md); UI rules are in [design](../design/current.md).

## Layers

`npm run lint` also refuses a random secret made outside `src/lib/private-link.ts` ([private links](../architecture/system.md#private-links)). It refuses an import against the layers and says where the code belongs: no React, Next.js or `@/app` in `src/domain`, no `@/app` in `src/lib` and `src/db`, and no tables or query helpers in `src/app`. `import type` and passing `db()` to a domain function are allowed. Exceptions stand with their reason in `eslint.config.mjs`; do not switch the rule off in a file. It sees imports only, so `db().query.orders` in a page still needs a reviewer's eye.

## API and errors

- Route handlers are adapters: parse input, authorize, call one domain action, serialize. No business rules or transactions in handlers.
- Admin routes use `executeAdminRoute` in `src/app/api/admin/module.ts` with the required permission. Routes about the signed-in user's own account (`/api/admin/profile`) pass `authenticatedOnly: true`: an active session in this shop, no permission. `tests/admin-routes-without-permission.test.ts` finds every admin route by itself and expects 403 for a signed-in person without permissions; the own-account routes are its only exceptions, each with a reason.
- Validate JSON, query, and path parameters at the boundary with zod; schema failures go through `fromZodError`.
- Expected domain failures throw `DomainError` with a stable code (`src/domain/errors.ts`). Handlers return `success(data, status)` or `failure(error, request)` from `src/app/api/response.ts`, which keeps the code, HTTP status, field errors, and correlation ID. Never expose stack traces, SQL, or another shop's data.
- Admin client code reads API responses with `readAdminResponse` or `adminRequest` (`src/app/admin/shared/admin-response.ts`) and files with `fetchAdminFile` instead of a bare `response.json()` or `response.blob()`: a proxy or platform error page is not JSON, and the screen must show the envelope message or its own failure message, not the JSON parser's text. A screen that loads one record shows its not-found message only for a 404 `NOT_FOUND`; any other failure shows the error message with its correlation ID (`adminLoadErrorMessage`). A failed save or export passes `supportIdOf(error)` to `AdminNote`, and no message names an HTTP status. `npm run verify:policy` rejects `response.ok ? response.json() : null` under `src/app/admin`, because it turns every failure into "not found".
- Concurrent edits carry `expectedVersion`; duplicate-sensitive writes carry an idempotency key. Never drop either from an existing contract. Shop settings are a deliberate exception: they send `expected` field values instead ([ADR-0020](../decisions/0020-shop-settings-field-level-concurrency.md)).
- Batch endpoints validate the whole request first (1–100 unique IDs, no unknown fields). See [orders](../product/orders.md) and [availability](../product/availability.md) for their atomicity rules.

## Database

- `src/db/schema.ts` is the schema source of truth; follow [database migrations](database-migrations.md) for any change.
- Every query and mutation is scoped by shop. Coupled effects (order + capacity + payment + audit) run in one transaction; concurrent updates use conditional `WHERE version = ?` updates.
- Return domain read models, not raw rows, where a read model exists.

## Frontend

- Keep the App Router server/client split; fetch on the server where possible.
- Storefront routes are explicit `fi`/`en`; use `src/lib/i18n` and the shared formatters. Translate labels at render time; never persist display text in place of status codes.
- Admin list state lives in the URL through the area's `url-state.ts`; keep existing query parameter names stable.
- Use native, accessible controls and the shared admin primitives in `src/app/admin/ui`.

## Security and operations

- `src/lib/env.ts` is the only place that parses runtime environment; see [environment](environment.md).
- Media goes through `src/lib/media-storage.ts` and must stay permission-protected.
- Logs are `console` records; never log secrets, tokens, passwords, full payment details, or unnecessary customer data.
- Production work follows [release](release.md) and [operations](operations.md).

## Tests

See [testing](testing.md): what each kind of change must test, and which verification command to run.
