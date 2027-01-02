---
status: current
area: product
code:
  - src/app/[locale]
  - src/app/admin
  - src/app/api
  - src/lib/permissions.ts
  - src/lib/env.ts
  - src/domain/shop-time.ts
  - src/domain/shop-location.ts
  - src/db/schema.ts
  - src/app/page.tsx
  - src/domain/page-visits.ts
last_verified: 2027-01-02
---

# Product overview

Metsänilo is a seasonal berry shop for one configured shop (`env().SHOP_ID`). Customers browse a Finnish/English storefront, reserve a package of berries for a fulfillment date, and choose pickup or delivery. Staff run orders, capacity, catalog, customers, pickers, reviews, settings, reports, and users in the `/admin` portal. Every feature and its connections are on [one page](features.md). This folder describes what the code does today; each file lists the code that implements it in its frontmatter.

## Global rules

- Single shop: every read and write is scoped to `env().SHOP_ID`; there is no tenant switcher or platform console.
- Money is integer cents (EUR). Volume and capacity are integer millilitres.
- Every date and time uses the shop's timezone (`shops.timezone`, read through `src/domain/shop-location.ts`), not the browser's or the server's (#1157).
- Expected domain failures return a stable error code (`DomainError`, `src/domain/errors.ts`) with HTTP status, field errors, and a correlation ID.
- Coupled changes and their audit entry commit in one transaction; an audit failure rolls back the change.

## Actors

| Actor | How they use the system | Access |
| --- | --- | --- |
| Customer (anonymous) | Storefront: browse, reserve, submit review | Public routes, no account |
| `ADMIN` | Owner; everything | All permissions, no overrides |
| `MANAGER` | Runs the shop day to day | All except `orders.delete`, `audit.export` |
| `STAFF` | Orders, pickup, delivery, payments, sold-out locks | See [access control](access-control.md) |
| `CONTENT_CREATOR` | Product copy, media, reviews, storefront theme | See [access control](access-control.md) |
| `system` | Automation run transitions | Audit actor name only |

## Surfaces

### Storefront (`src/app/[locale]`, locales `fi` and `en`)

| Route | Purpose |
| --- | --- |
| `/{locale}` | Home: products, featured reviews |
| `/{locale}/reserve` | Order form (product, package, date, method, contact) |
| `/{locale}/how-it-works`, `/{locale}/about` | Info pages; can be hidden in settings |
| `/{locale}/reviews` | Published reviews; can be hidden. `classic` has the review form here, in a popup |
| `/{locale}/reviews/write` | The review form of a new look; hidden with Reviews. `classic` redirects to Reviews |
| `/{locale}/become-a-picker` | Become a picker: the page and its form ([pickers](pickers.md)); off until Settings turns it on, in every look |
| `/{locale}/picker/{token}` | Private trips and answers for a team member ([pickers](pickers.md)); never counted as a visit, independent of sign-up |
| `/{locale}/order/{token}` | The customer's [page of one order](orders.md#the-customers-page-1218), behind its private link; in no menu, never counted, off until Settings turns it on |
| `/fi/tietosuoja`, `/en/privacy` | Privacy notice; always on |
| `/fi/evasteet`, `/en/cookies` | Cookies: what the shop stores in a browser; always on |

The bottom of every page with a footer links to the privacy notice and Cookies, and the two link to each other (#1251). Both have one text for every look, inside the frame of the published look and theme, and use the shop's phone from Settings. The notice also uses the legal name, the business ID and the email; without an email in Settings it gives an address from the code, because it must always say how to ask (#1519).

This section describes the look `classic`, which customers see until the owner publishes another. Staff can try or publish [Sato](settings-and-themes.md#storefront-looks-and-themes-admintheme-thememanage), which draws every page of the shop. Its How to reserve page also names the payment methods that are on in Settings and says how to cancel. When Settings turns the [website chat](../design/inbox-chat-waiting-list/chatbot.md) on, Sato shows "Ask us" in the top menu on a computer and in a bar at the bottom on a phone, and as a line in the help box of the reservation steps (#1200). The classic look never shows it. When Settings also lets customers write to staff, the chat has "Write to our staff" (#1205, [inbox](inbox.md#the-customers-side-1205)). When Settings lets them reserve there, the chat asks for the berries, day and name, and makes the same order as the reservation page (#1210).

- The shop stores nothing in the browser of a customer who looks around and reserves. A customer who writes to staff in the chat gets one cookie, `metsanilo-chat` (#1205). `BROWSER_STORAGE` in `src/lib/browser-storage.ts` lists it and everything that is stored for staff (cookies, local storage, and unfinished [inbox](inbox.md) replies and notes in the tab), with its purpose and time; Cookies and Settings show it. `tests/browser-storage.test.ts` fails when the code stores anything else, when a sign-in sets another cookie, or when a page loads something from another company. Before customers get any more storage, change the list, Cookies and the privacy notice. The owner accepts their words.
- The privacy notice (`src/app/privacy-notice.tsx`) has one part for each subject, with what, why, how long and the day its words last changed; the page shows the newest day. A new feature adds its own part when it goes live, not before. The owner approves the words in both languages (#730). The paragraphs about the page of an order, under Reservations, and about asking for a review, under Reviews, show only while Settings has that page on.

An address that does not exist answers 404 in the shop's theme (#1139). In Sato that page also has the menu and the shop's contact. A page hidden in settings answers 404 too, and no menu or footer links to it. How it works, About us, Reviews and Become a picker read these settings and the shop's phone and email through `getStorefrontShop` (`src/domain/availability.ts`), so they behave the same while the web shop is paused (#1158).

While the web shop is paused, the home and reserve pages keep their menu, reviews and contact details, and show at the top that online reservations are paused, with buttons to call and to send a text message, or to write an email when the shop has no phone number (`src/app/[locale]/_looks/classic/paused-notice.tsx`). The home page keeps the products with photos, all their sizes (otherwise at most three and a link to the rest) and prices, because staff still take orders by phone, but marks each one as paused and links none of them; it hides the next pickup, the litres left and the reserve button. On the reserve page the message replaces the form (#917, [design](../design/paused-shop/README.md)). "Shop is not configured" means that the shop does not exist.

#### Visit counts (#1252)

While **Count visits** is on in [Settings](settings-and-themes.md#shop-settings-getput-apiadminshop-settings) (off by default), each opening of a shop page adds one to a total in `page_visit_counts`. The [Visits report](reports-and-dashboard.md#visits-1253) shows the totals. Why: [ADR-0027](../decisions/0027-count-visits-as-daily-totals.md).

| Rule | Behavior |
| --- | --- |
| A total | Day in the shop's time zone, page, source, berry, number. Nothing else is saved |
| Counted pages | Home, reserve, how it works, reviews, write a review, about, become a picker |
| Source | `INSIDE` when the visitor comes from a page of the shop. Else `?from=facebook`, `instagram`, `whatsapp` or `sms` in the link, else the referring site (`FACEBOOK`, `INSTAGRAM`, `WHATSAPP`, `GOOGLE`, `OTHER_SITE`), else `UNKNOWN` |
| Front door | `/` redirects to `/fi` and keeps `?from=` |
| Berry | `?product=` of the reserve page when it is a berry of this shop, else empty. Changing the berry or step on that page is not a new opening |
| Not counted | Known robots and link previews, browser prefetches, a browser that holds a staff sign-in cookie (so no try-out either), pages that do not exist or are off, the pages behind private links (picker, order), the privacy notice, Cookies |
| Timing | Counted after the page is sent. A failed count is logged and the page is unaffected |
| Texts | While on, Cookies and the privacy notice say that openings are counted |

### Admin portal (`src/app/admin`)

| Area | Path | Read permission |
| --- | --- | --- |
| Dashboard | `/admin` | `dashboard.read` (without it, `/admin` redirects to the first module the user can open) |
| Orders, order detail/edit | `/admin/orders` | `orders.read` |
| New order, past order | `/admin/manual-orders`, `/admin/manual-orders/past` | `orders.create` |
| Availability | `/admin/availability` | `availability.read` |
| Products | `/admin/products` | `catalog.product.read` |
| Seasons, with one open | `/admin/seasons` | `catalog.product.read` |
| Review orders | `/admin/seasons/reconciliation` | `orders.season_link` |
| Storefront photos | `/admin/media` | `media.read` |
| Look and theme | `/admin/theme` | `theme.manage` |
| Customers | `/admin/customers` | `customers.read` |
| Pickers | `/admin/pickers` | `pickers.read` |
| Trips | `/admin/pickers/trips` | `picking.read` |
| To pay | `/admin/pickers/to-pay` | `picking.pay` |
| Reviews | `/admin/reviews` | `reviews.read` |
| Reports | `/admin/reports` | any `reports.*.read` |
| Notifications | `/admin/notifications` | `notifications.read` |
| Settings | `/admin/settings` | `settings.read` |
| Users | `/admin/users` | `shop_users.read` |
| Audit log | `/admin/audit` | `audit.read` |
| Profile, change password, login | `/admin/profile`, `/admin/change-password`, `/admin/login` | signed in |

### API groups (`src/app/api`)

| Group | Notes |
| --- | --- |
| `/api/public/orders`, `/api/public/reviews` | Unauthenticated submission. Reviews have a request limit and also take the token of a [private link](orders.md#the-customers-private-link-srcdomainorder-linksts-1217) |
| `/api/public/orders/cancel-request` | The customer [asks to cancel](orders.md#asking-to-cancel-1221) with the token of the private link, from the shop's own pages only, with a request limit |
| `/api/public/waiting-list`, `/api/public/picker-applications` | Unauthenticated submission from the shop's own pages only, with a request limit ([waiting list](waiting-list.md), [pickers](pickers.md)) |
| `/api/public/picker/{token}` and `/trips/{id}` beneath it | Read trips and answer as the linked picker. Separate limits for reads and answers. |
| `/api/public/catalog` | Unauthenticated, read-only: what the reserve page shows ([public catalog](catalog-and-media.md)) |
| `/api/auth/better/*`, `/api/auth/session`, `/api/auth/change-password` | Better Auth sign-in and session |
| `/api/admin/*` | One folder per area above; every route runs through `executeAdminRoute` (`src/app/api/admin/module.ts`) with a server-side permission check |
| `/api/health` | Env parsing and DB connectivity only |

## Business areas

| Doc | Covers |
| --- | --- |
| [orders.md](orders.md) | Intake, idempotency, pricing, payments, refunds, lifecycle, batches, historical orders, identity review, the private link of an order |
| [availability.md](availability.md) | Capacity, seasons, resolver, sold-out, cutoff, planning |
| [catalog-and-media.md](catalog-and-media.md) | Products, packages, product copy, media |
| [customers.md](customers.md) | Identity matching, merge, consent, retention, anonymization |
| [pickers.md](pickers.md) | People who want to pick with the shop: list, statuses, note, adding by hand, the usual picker prices, trips, private links, litres and payments |
| [waiting-list.md](waiting-list.md) | Places in line for a full day or any new day: the shop's form, rules, first in line, the list for staff, API |
| [inbox.md](inbox.md) | Conversations with customers: rights, the rule for each event, new and needs reply, storage, and the screen for staff |
| [reviews.md](reviews.md) | Submission, moderation, verification, rollup |
| [access-control.md](access-control.md) | Roles, permissions, overrides, UI rule, sessions, audit log |
| [reports-and-dashboard.md](reports-and-dashboard.md) | Reports, dashboard figures |
| [settings-and-themes.md](settings-and-themes.md) | Shop settings, locations, payment methods, sources, themes |
| [notifications-and-automation.md](notifications-and-automation.md) | Inbox, read state, manual automation runner |
| [glossary.md](glossary.md) | Terms |

## What is NOT built

Capabilities that are deferred or planned (MFA, multi-shop, payment gateway, invoices, CMS, scheduled automation, messaging integrations, admin localization, and others) are listed in [docs/roadmap/backlog.md](../roadmap/backlog.md). Permission names in `COMING_SOON_PERMISSIONS` (`src/lib/permissions.ts`) are placeholders, not features.
