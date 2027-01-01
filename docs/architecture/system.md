---
status: current
area: architecture
code:
  - src/app
  - src/proxy.ts
  - src/app/api/admin/module.ts
  - src/app/api/response.ts
  - src/app/api/public/orders/route.ts
  - src/domain/orders.ts
  - src/domain/order-intake.ts
  - src/domain/availability-resolver.ts
  - src/domain/request-limits.ts
  - src/domain/page-visits.ts
  - src/app/[locale]/_shop/count-opening.ts
  - src/domain/chat
  - src/domain/inbox
  - src/app/api/request.ts
  - src/lib/private-link.ts
  - src/domain/order-links.ts
  - next.config.ts
  - src/db/client.ts
  - src/db/schema.ts
  - src/lib/admin-list-query.ts
last_verified: 2027-01-01
---

# System architecture

One Next.js 16 App Router application (React 19, TypeScript) serves the storefront, the admin portal, and the HTTP API. It runs on Vercel and stores everything in Turso. There is no separate worker, queue, or scheduler. What each business area does is in [docs/product/](../product/overview.md); external services are in [integrations](integrations.md).

## Layers

```text
src/app      pages, components, route handlers      ─ compose
   ↓
src/domain   business rules, transactions, read models
   ↓
src/db       Drizzle schema + client   ·   src/lib  env, permissions, auth, i18n, formatting, media storage
   ↓
Turso/libSQL   ·   local filesystem (dev) / Vercel Blob (prod) for media
```

- `src/app` may import `src/domain` and `src/lib`. Pages and handlers hold no business rules and run no transactions of their own.
- `src/domain` never imports React or browser code.
- `src/db` is infrastructure, not workflows.
- Lint checks these imports: see [layers](../engineering/standards.md#layers).

## Request paths

**Public order** (capacity-sensitive and idempotent):

```text
POST /api/public/orders
  → parse and normalize input (src/domain/order-input.ts)
  → order intake (src/domain/order-intake.ts, called from src/domain/orders.ts) in one transaction:
       idempotency lookup → product, package, availability checks
       → conditional capacity reservation → customer identity match/create
       → order snapshot, audit entry, notification
  → success/failure (src/app/api/response.ts) with correlation ID
```

**Admin command:**

```text
admin component → /api/admin/<resource> route
  → executeAdminRoute (src/app/api/admin/module.ts):
       authenticate → check shop membership and permission → parse input
  → domain action with actor and shop context (expectedVersion where edits can race)
  → success/failure response
```

Shop settings deliberately use no `expectedVersion`: they compare the loaded field values instead ([ADR-0020](../decisions/0020-shop-settings-field-level-concurrency.md)).

`src/proxy.ts` sets locale headers, forwards the requested admin path (`x-admin-requested-path`) so `adminContext` can return an expired session there after sign-in, and turns away obviously unauthenticated admin/API requests early. It is not the authorization boundary; `executeAdminRoute` is.

Availability for a date is resolved by `src/domain/availability-resolver.ts`: when a product season covers the date, only that season's row is used; the legacy row without a season applies only when no season covers the date. With `SHARED_SEASONS_ENFORCED` on, legacy rows never sell; they only hold the reservations of orders placed before the [season cutover](../engineering/operations.md#season-cutover).

## Website chat answers

`answerQuestion` (`src/domain/chat`, #1198) answers a question in Finnish or English without AI: word lists find the topic (`match.ts`, `words.ts`), and `answer.ts` builds the answer from `getPublicCatalog`, `pickupDetails`, the shop's contact details and `paymentText` at that moment. The berries, days and litres come from `src/domain/storefront-offer.ts`, the same functions as the reservation page. It saves nothing. `shop.ts` reads the shop and staff's changes in `chat_topics` for each question (#1206); staff change them through `/api/admin/chat` (`staff-answers.ts`). The plan: [chatbot.md](../design/inbox-chat-waiting-list/chatbot.md).

The public API (`src/app/api/public/chat`, #1199) wraps it, and the window of the new looks asks it ([rules](../design/storefront/rules.md#the-website-chat), #1200).

| Route | Does |
| --- | --- |
| `GET /api/public/chat/start?locale=` | The greeting, a notice when the shop is paused or the season is over, six topics and the shop's contact (`chatStart`). Refuses `Sec-Fetch-Site: cross-site` |
| `POST /api/public/chat/questions` | `{ locale, question }` (at most 500 letters) or `{ locale, topic, productId? }`, where the topic can also be an own answer of the shop (`custom:<id>`). Either can carry `draft`, or `{ locale, draft }` alone is a step of an order (below). Answers with `askChat`, which counts the question for the shop's day and topic in `chat_daily_counts`. A typed question it did not understand is kept in `chat_unknown_questions` after `cleanQuestion` takes out numbers, addresses and words that look like names, unless nothing is left |
| `POST /api/public/chat/feedback` | `{ locale, topic, helped }` for a topic that has an answer. Only counted |

- Writing to staff (#1205) has five more routes, through `visitorRoute`: `POST /conversations`, `GET` and `DELETE /conversation`, `POST /conversation/messages` and `/conversation/seen`. The visitor's key comes from the cookie `metsanilo-chat`, never from the address, and no route takes a conversation's ID. They need `shops.chat_staff_enabled` to write; reading and ending work without it. What they do: [inbox](../product/inbox.md#the-customers-side-1205).
- Orders in the chat (#1210) need `shops.chat_enabled` and `shops.chat_orders_enabled`, both set in Settings, Website chat. Without them a draft gets `409 CHAT_OFF` and no answer has “Reserve here”. `reply.ts` decides whether words start, continue, stop or end an order; `order-words.ts` and `read-numbers.ts` read the berry, litres, day and method; `order.ts` checks the draft with `storefront-offer.ts` and says the next step. The draft (`productId`, `volumeMl`, `date`, `method`, `missedDate`) stays in the browser and is strict: a name, phone number or address is refused. A step saves, holds, counts and keeps nothing. When the words are not sure (two amounts, “after Thursday”, “5-7.8.”), the step asks. A complaint, a return, an order made already or a question never starts one.
- `POST /api/public/chat/orders` (`orderFromChat` in `src/domain/chat/orders.ts`, #1210) makes the order with `submitOrder`, so the reservation page's rules decide, and answers as `POST /api/public/orders`. The strict form has no email, message or permission for offers. `entryPoint: "CHAT"` is a separate argument of `submitOrder`, so no request can set it. One visitor may send 3 an hour (`chat_order`); a wrong form and a repeat of a saved order do not count, an attempt on a day that filled up does, and a repeat works also after the switch was turned off. Two identical requests at the same moment make one order but count twice. After the order is saved, `linkChatOrder` links it to the conversation in the same browser when the number is the same (`ownConversation`); a failed link is only logged.
- Both POSTs above check `assertSameOrigin`, take at most 4 KB, and allow one visitor 30 a minute each (`chat_question`, `chat_feedback`) with `limitRequests`.
- Every answer, errors too, has `Cache-Control: no-store`. The question is never in a URL, a log or an error.
- `shops.chat_enabled` (off until staff turn it on in Settings, Website chat) gates all three with `409 CHAT_OFF`. A paused shop still answers, with what to do and the shop's contact.
- A preview of a look sends `preview=1` to `/start` and `preview: true` to `/questions` (#1200). Only a session with `theme.manage` may: the chat then answers also while it is off, and counts and keeps nothing. Without the permission the request is refused. A preview sends no feedback.
- The cleanup deletes the counts after 15 months and the questions 30 days after they were first asked ([customers](../product/customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194)).

## Inbox

`src/domain/inbox` (#1201) holds the conversations: one function per event in `conversations.ts`, each in one transaction; what staff read in `views.ts`; who is writing and blocking, saved on the contact, in `contacts.ts`; who watches the chat today in `watch.ts`; who has waited too long, with `src/domain/answer-hours.ts` (#1438); the customer's side in `visitor.ts` (#1205); and storage, erasing and joining in `retention.ts`, which `CUSTOMER_RECORDS` and `cleanUpOldData` call. `waiting-link.ts` is the only file that knows both the inbox and the waiting list; `src/domain/waiting-list.ts` never imports the inbox. Only the website chat exists. The staff API under `src/app/api/admin/inbox` (#1202) calls it, and the screen in `src/app/admin/inbox` (#1203) asks its `/updates` route every few seconds. What it does: [inbox](../product/inbox.md).

## Shared season storage

```mermaid
erDiagram
  seasons o|--o{ harvest_seasons : groups
  products ||--o{ harvest_seasons : participates
  harvest_seasons o|--o{ availability : plans
  harvest_seasons o|--o{ orders : reserves
  harvest_seasons o|--o{ orders : attributes
```

| Storage | Meaning and constraints |
|---|---|
| seasons | Shop, ID, FI/EN names, inclusive dates, status, notes, version, archive and timestamps. |
| harvest_seasons | Existing ID, product, nullable shared_season_id, harvest dates, status, target in ml, notes, version and archive. Unique shop/season/product membership. Migrations 0052 and 0053 guard shop and product ownership, status and target. |
| availability | Keep season_id as the assignment. One row per shop/product/assignment/day and a separate unique legacy day. |
| orders | Keep season_id as the original reservation. reporting_assignment_id optionally changes credit. Preserve package, price in cents and volume in ml. |

Example upgrade: map blueberry H1 and raspberry H2 to S1 after review. Existing H1 capacity and orders keep H1. A legacy delivery can gain reporting link H2 while its reservation stays null. Never infer membership from labels alone.

See [season operations](../product/availability.md#shared-season-api) and [ordering decisions](../decisions/0021-shared-season-ordering-policy.md).

## Frontend structure

- **Storefront:** server-rendered pages under `src/app/[locale]` (`fi`, `en`) with client components for the reservation form, galleries, reviews, and navigation. A page loads its data from `_shop/` and draws it in the shop's look, one private folder for each in `_looks/` ([rules](../design/storefront/rules.md#building-a-look)). After a refusal, their form reads the days again from `GET /api/public/catalog`.
- **Admin:** one folder per area under `src/app/admin/<area>`. Orders and customers split into `list/`, `detail/` and `actions/` (orders also `form/`), and products keep their harvests in `seasons/`. `media/` has the photo parts that products, Settings and the Storefront photos page share. Availability is one page: `availability-page.tsx` with the day panel, the plan form, their requests in `requests.ts`, and the address in `url-state.ts`. Seasons is one page too: the list in `seasons-workspace.tsx`, the open season in `season-panel.tsx`. Shared primitives are in `src/app/admin/ui` ([design](../design/current.md)).
- **State:** local React state, URL state (`src/lib/admin-list-query.ts` and each area's `url-state.ts`), and server queries. No global client state library; keep state local to the feature.
- Navigation shows only pages the user can open, but the server still authorizes every request.

## Request limits

`limitRequests` (`src/domain/request-limits.ts`, #1194) counts the requests of one visitor for one kind of request in fixed windows, and answers `429 TOO_MANY_REQUESTS` over the limit. The routes that use it are `POST /api/public/waiting-list` (#1195), `POST /api/public/picker-applications` (#1186, 5 per 15 minutes), the website chat's `POST /api/public/chat/questions` and `/feedback` (#1199, 30 a minute each), `/conversations` (3 an hour) and `/conversation/messages` (20 in 10 minutes, #1205), and `/orders` (3 an hour, #1210), `POST /api/public/reviews` (#1217, 10 per hour), `POST /api/public/orders/cancel-request` (#1221, 10 per hour), and the [picker's own page](#private-links) and its two routes (#1190); sending a reservation is in the [backlog](../roadmap/backlog.md). All that write, but the reviews, also refuse another website or a request without `Origin` with `assertSameOrigin`, shared with the session route.

```ts
await limitRequests(db(), { kind: "waiting_list", max: 5, windowMinutes: 60 }, visitorAddress(request));
```

- `visitorAddress` (`src/app/api/request.ts`) reads the address from `x-forwarded-for`, which Vercel [overwrites](https://vercel.com/docs/headers/request-headers) so that nobody can choose it. With a proxy in front of Vercel, `x-vercel-forwarded-for` would be the safer one. Without the header, as on a laptop, all visitors share one count.
- The address is stored nowhere. `request_limits` holds an HMAC of it with the shop's random key of the day (`request_limit_keys`). While that key exists, somebody with the database could still try addresses against the hash, so the key is deleted together with the counts, from the next day on. A database backup keeps the key and the counts of its day until the backup is destroyed ([backups](../engineering/operations.md#backups)).
- A day is the shop's, by the time zone in Settings. A new day has a new key, so the counts start from zero at midnight.
- Adding one and checking the limit are one statement. A refused request writes nothing.
- People behind one network share a limit, so a limit must leave room for them. Vercel [has no IPv6](https://vercel.com/docs/domains/troubleshooting#ipv6-support) today; with it, one visitor could change address freely and pass every limit.

## Visit counts

Each shop page tells `showLook` how its opening is counted. `countOpening` (`src/app/[locale]/_shop/count-opening.ts`) reads the request headers with `visitSource` while the page is drawn, keeps none of them, and runs `countVisit` (`src/domain/page-visits.ts`) in `after()`. `countVisit` adds one in a single upsert on `page_visit_counts`, so openings at the same moment all count. Rules: [visit counts](../product/overview.md#visit-counts-1252).

## Private links

A private link is an address with a secret, for somebody without an account ([ADR-0028](../decisions/0028-private-links.md)). `src/lib/private-link.ts` is the shared part and knows no table or feature:

- `PrivateLinkToken.make()` and `.read(value)`: 128 random bits. `read` gives `null` for anything of another shape, so the database is not asked.
- The token prints as `[private link]`. It comes out only through `inQuery` (one query; its error is replaced, because it would name the secret) and `path` (the address to give away).
- `privateLinkEnd(days, months, timezone)`: the end of the day `months` after the latest of `days`.
- Admin screens put a `path` into a message with `withPrivateLink` (`src/app/admin/shared/message-link.ts`), which replaces `[linkki]`, for order and picker links.
- ESLint (`privateLinkRule` in `eslint.config.mjs`) refuses `randomBytes`, `randomFill` and `getRandomValues` in `src` outside this file and a short list of other files, each with its reason. It cannot see a link made in one of those files, or an id from `randomUUID()` used as a secret: reviewers check that.

Orders use `order_links` and `src/domain/order-links.ts` ([rules](../product/orders.md#the-customers-private-link-srcdomainorder-linksts-1217)). [Pickers](../product/pickers.md#the-pickers-own-page-1190) use the unique nullable `pickers.link_token` and `src/domain/picker-links.ts`. Only a `TEAM` member in this shop matches. The answer transaction checks the link again. Renewing replaces the secret and leaving clears it.

Private pages pass `opening: null`, set no cookie, use an anonymous title and send `noindex, nofollow` and `no-referrer`. Serve them dynamically without storage. A dead link shows anonymous help with HTTP 200 so its holder sees how to reach the shop instead of the generic 404. The picker API returns 404 and `no-store`. `next.config.ts` sends the two headers for the picker's and the order's paths and keeps those paths out of the terminal of `next dev`; the web host's own request log still has the address ([ADR-0028](../decisions/0028-private-links.md#consequences)). A new kind of private page adds its paths there; `tests/private-link.test.ts` fails for an address with a secret that is missing.

The picker page and its GET share 120 opens per connection per 15 minutes. Its same-origin PUT allows 30 answers in that time. Limits apply before looking up the person. Opening the page of an order has no limit.

## Runtime processes

| Process | Runs where | Trigger |
|---|---|---|
| Web app and API | Vercel functions | HTTP |
| Time-based automation (confirmed → picking, reminders) | Web app | An operator clicks **Run automation** on the dashboard ([decision 0006](../decisions/0006-manual-time-based-automation.md)) |
| Cleanup of old data | Web app | Somebody opens the dashboard ([customers](../product/customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194)); also the retention script |
| Migrations, seed, retention | Operator's machine | By hand ([release](../engineering/release.md), [operations](../engineering/operations.md)) |
| CI | GitHub Actions | PRs and pushes to `main` |

The `outbox_jobs` table exists but nothing reads or writes it; see [open questions](../roadmap/open-questions.md).
