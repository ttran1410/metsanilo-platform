---
status: current
area: settings
code:
  - src/domain/admin-settings-actions.ts
  - src/domain/admin-fulfillment-actions.ts
  - src/domain/settings-conflict.ts
  - src/domain/shop-location.ts
  - src/app/phone-countries.ts
  - src/app/country-list.tsx
  - src/domain/finnish-towns
  - scripts/finnish-towns.ts
  - src/domain/pickup-details.ts
  - src/domain/answer-hours.ts
  - src/domain/payment-methods.ts
  - src/domain/payment-method-names.ts
  - src/domain/admin-payment-method-actions.ts
  - src/domain/admin-order-source-actions.ts
  - src/domain/storefront-themes.ts
  - src/domain/storefront-looks.ts
  - src/domain/storefront-look-registry.ts
  - src/domain/admin-storefront-theme-actions.ts
  - src/lib/order-sources.ts
  - src/lib/business-id.ts
  - src/app/api/admin/shop-settings
  - src/app/api/admin/fulfillment-locations
  - src/app/api/admin/payment-methods
  - src/app/api/admin/order-sources
  - src/app/api/admin/storefront-theme
  - src/app/admin/settings
  - src/app/admin/theme
  - src/app/[locale]/_shop/try-look.ts
  - src/app/[locale]/_shop/trying-bar.tsx
last_verified: 2027-01-01
---

# Settings and storefront themes

Settings configure the single shop: identity, contact and location, which storefront info pages are visible, whether visits are counted, the same-day cutoff, the refund window, whether public ordering is open, pickup and delivery locations, accepted payment methods, and order channels. The storefront theme is chosen from five presets through a draft → publish → restore flow.

## Settings workspace (`/admin/settings`)

The page needs `settings.read`. It has sections, one at a time, and one save button for all of them (#960). `?section=` names the section, and older names still open the right one.

| Section (`?section=`) | Holds | Read | Change |
| --- | --- | --- | --- |
| Shop details (`identity`) | Names, business, contact, [location](#location-1157), taking orders | `settings.read` | `settings.operational` |
| – Shop logo, in Shop details | The [logo](catalog-and-media.md#photos-in-the-admin-953), the same as on `/admin/media` | `media.read` | `media.write` |
| Pickup and delivery (`fulfillment`) | [Fulfillment locations](#fulfillment-locations-fulfillment_locations) | `settings.fulfillment.read` | `settings.fulfillment.manage` |
| Payment methods (`payments`) | [Payment methods](#payment-methods-shop_payment_methods) | `settings.read` | `settings.operational` |
| Picker prices (`pickerPrices`) | The usual [picker price](pickers.md#picker-prices-1188) of each berry and what the two quality levels mean | `settings.read` and `pickers.read` | `pickers.manage`; `settings.operational` plays no part |
| Order sources (`channels`) | [Order channels](#order-channels-order_sources) | `settings.sources.read` | `settings.sources.manage` |
| Website chat (`chat`) | "Show the chat on the website", saved as `chatEnabled` (`shops.chat_enabled`, #1199), and while it is on "Customers can write to staff", saved as `chatStaffEnabled` (`shops.chat_staff_enabled`, #1205), and "Customers can reserve in the chat", saved as `chatOrdersEnabled` (`shops.chat_orders_enabled`, #1210). All three are off until somebody turns them on. With the second box ticked, also before it is saved, "When we answer" has the reply time that customers read before and after writing, in both languages and at most 120 letters (`chatPromiseFi`, `chatPromiseEn`, #1206). The same block has the days and the times from and to when staff answer (`answerHours`, #1438), which decide who has [waited too long](inbox.md#waiting-too-long-1438). "Open bot answers" leads to [Bot answers](inbox.md#bot-answers-admininboxbot-answers-1206), also while the chat is off, for somebody with `inbox.read`. Without the second one the chat has no "Write to our staff", and customers who have written can only read. Without the third one no answer has "Reserve here", and a reservation that is open in the chat leads to the reservation page. While the first is off the chat's API answers `409 CHAT_OFF`, and the shop hides "Ask us" ([chatbot](../design/inbox-chat-waiting-list/chatbot.md)). Only Sato shows the chat (#1200); staff with `theme.manage` can try it in the look preview while it is off, and nothing they ask is counted | `settings.read` | `settings.operational` |
| Refunds and cutoff (`limits`) | Refund window, same-day cutoff | `settings.read` | `settings.operational` |
| Customer levels (`levels`) | Who is a VIP or a regular, with the result before saving | `settings.read`; the result also needs `settings.operational` and `customers.read` | `settings.operational` |
| Customer data (`data`) | How long customer data is kept, as text only (#1120) | `settings.read` | Nobody: ADR-0016, 0018, 0019 and 0025 decide it |
| Storefront (`storefront`) | Page visibility, the **Count visits** switch (block Visits), links to Photos and Look and theme, and, to read only, what the shop [stores in browsers](overview.md#storefront-srcapplocale-locales-fi-and-en) (#1251) | `settings.read` | `settings.operational` |

- A section the person may not read is not shown and not requested. One they may read but not change is read-only and names the missing permission.
- Customer data takes its 24 and 12 months, and the chat's 15 months and 30 days, from `src/domain/customer-data-periods.ts`, which the [retention code](customers.md#retention-and-anonymization) uses too. When a decision changes what is kept, change the text in `customer-data.tsx` with it. "Deleted by itself" names what the [cleanup](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194) deletes (#1194).
- The header counts the changes that are not saved, over all sections. Every record is its own request, so a save can partly succeed: the message then says how many were saved, and the rest stay on the page.
- The page checks every field first, with the schemas of the API, and sends nothing while one is wrong. It then opens the section of the first wrong field and moves the focus there.
- After a conflict the message names the field, the person and the time. "Load the latest version" takes the other person's value for those fields and keeps the other changes.
- After a save without an answer, the next save first loads what is there, so it never sends a change twice.
- Leaving with changes asks: leave and lose them, stay, or save and leave. The focus starts on staying. It asks for a link and for Back in the browser; Back between sections does not ask. For closing or reloading the tab the browser asks.
- Adding or deleting a place or source, and changing the logo, happens at once and is not part of the save button.
- Under 640 px the page first lists the sections, with the switch for taking orders. The bar with the save button replaces the tabs while something is not saved.

## Shop settings (`GET`/`PUT /api/admin/shop-settings`)

| Section | Fields |
| --- | --- |
| Identity and contact | `nameFi`, `nameEn`, `businessName`, `businessId`, `phone`, `email`, `hours` |
| Location | `country`, `usualCity`, `timezone` |
| Page visibility | `howItWorksVisible`, `aboutUsVisible`, `reviewsVisible`, `pickersVisible` (Become a picker, #1186; off by default, and only `true` turns it on), `waitingListVisible` ("Waiting list": a full day, or a berry without free days, in the new looks offers the [waiting list](waiting-list.md#in-the-shop-1196), #1196, #1209; off by default, only `true` turns it on, and turning it off shows what else changes), `orderPageVisible` ("Customer's order page", tick "Customers can follow their order": the [page behind an order's private link](orders.md#the-customers-page-1218), and every new order then gets a link, also one that staff make (#1220, #1415); off by default, only `true` turns it on. While off, every link says "This link does not work"; turning it on again brings them back) |
| Visits | `visitCountingEnabled` (default off): what is [counted](overview.md#visit-counts-1252). A change needs `settings.operational` and is audited, like the other fields |
| Website chat | `chatEnabled` (default `false`, #1199), `chatStaffEnabled` (default `false`, #1205), `chatOrdersEnabled` (default `false`, #1210), `chatPromiseFi`, `chatPromiseEn` (never empty; default "Vastaamme yleensä saman päivän aikana." and "We usually answer the same day.", #1206), `answerHours: { days, from, to }` (#1438; `days` 1 to 7 from Monday, times HH:MM; default every day 08:00 to 20:00), sent and compared as one value. It needs at least one day and `from` before `to`, so the hours cannot cross midnight, else `422 VALIDATION_ERROR` |
| Same-day cutoff | `sameDayCutoffEnabled`, `sameDayCutoffTime` (default `15:00`) |
| Web shop orders | `active` — `false` pauses orders from the web shop; staff can still [enter orders](orders.md) (#928). The home and reserve pages then [say so](overview.md#storefront-srcapplocale-locales-fi-and-en) (#917). Page visibility and the contact details on How it works, About us and Reviews do not change (#1158) |
| Refund window | `refundWindowDays`: `0` (Off, no limit, default), `1`, `3` or `7`; any other value is `422 VALIDATION_ERROR`. How refunds use it: [orders](orders.md#payments-and-refunds) |
| Customer levels | `customerLevels: { periodMonths: 12, 24, 36 or null, vipMinOrders, vipMinVolumeMl, regularMinOrders }`, sent and compared as one value. Every number is 1 or more, and a regular needs fewer orders than a VIP. How levels work: [customers](customers.md#customer-levels-srcdomaincustomer-levelsts-951). |

- A save changes only the fields sent. The client sends loaded values in `expected`; the update applies only if every expected field is unchanged (missing text counts as `""`), else `409 STALE_VERSION` with a [conflict detail](#conflicts). There is deliberately no `shops.version`/`expectedVersion`, so edits to different fields from stale sessions both succeed ([ADR-0020](../decisions/0020-shop-settings-field-level-concurrency.md)).
- `phone` is empty or a number that follows the [phone number rule](orders.md#phone-numbers-srcdomainphone-numberts-1157), and is saved in the international form. The shop shows it with spaces, such as `+358 40 123 4567`. A number saved before #1157 stays as it was typed until somebody changes it, but the shop shows it the same way.
- `businessId` is empty or a Finnish business ID: seven digits, a dash and the right check digit. Refused input is `422 VALIDATION_ERROR` with the field in `fieldErrors`.
- The change and its `shop.settings_updated` audit (actor, before/after of changed fields, valid correlation ID) commit together; a no-op writes no audit; an audit failure rolls back.
- Info pages (How it works, About, Reviews) are fixed localized pages; settings only toggle visibility. There is no general CMS.
- The pickup time (`pickupTime`, default `20:00`), the fallback pickup name, address and instructions, and slug are set at seed time; there is no UI for them. It is the latest time, so customers always read "klo 20.00 mennessä" or "by 20:00" (`byTime` in `_shop/order-words.ts`, #1421).

### Location (#1157)

Where the shop is decides what its phone numbers, addresses, dates and times start from. A shop is in Finland, Pori and Helsinki until somebody changes it.

| Field | What it does |
| --- | --- |
| `country` | Two letters. A phone number without a country code belongs to it ([phone number rule](orders.md#phone-numbers-srcdomainphone-numberts-1157)), and it decides which [postcodes](orders.md#the-postcode-of-a-delivery-srcdomainpostcodets-1172) are accepted |
| `usualCity` | Filled in on a [new delivery](orders.md#the-city-of-a-delivery-1157), for staff and customers. Empty for none |
| `timezone` | What counts as today, the last time for orders, and every time and date shown or exported |

- An unknown country, or a time zone that is not one of the country's, is `422 VALIDATION_ERROR` on its field. The check is on the two together after the change, so a country sent alone is refused when the saved time zone does not fit it (#1172).
- Choosing another country selects its main time zone and empties the city. A note says before saving what follows. Choosing the saved country again brings its city and time zone back.
- A change moves nothing that is saved: phone numbers, addresses, the days of orders and prices stay. Prices stay in euros and the business ID stays Finnish. A refund window that is open can end at another hour.
- The list of time zones comes from the server (`allTimeZones`), because not every browser knows the zones of a country. A zone that the browser is too old to show is left out.
- After the save, the open page takes over the new values. Another open admin page has the old ones until it is loaded again.
- `phone` is read with the country that was saved before, also in the save that changes the country, because the field showed that country's code. The page sends it with that code, also after a lost answer or a conflict.

#### Finding the country and the city (#1229)

| Field | Rule |
| --- | --- |
| Country | A button with the flag and the name. It opens the same [list of countries](orders.md#phone-numbers-srcdomainphone-numberts-1157) as the phone field, with a search. The saved country, Finland and its neighbours come first. The chosen country is marked, so Enter alone changes nothing. Choosing it again keeps a city and a time zone that are not saved yet |
| Usual city | A text field. Any text is accepted and saved as typed |
| Suggestions | Only while the country in the form is Finland. Up to six towns that start with the text, municipalities first, so that `po` shows Pori and not only villages. Capitals and accents do not matter: `aane` finds Äänekoski |
| No match | "Not in the list of towns. You can still use it." |
| Keys | Arrow keys mark a town and Enter chooses it. With none marked, Enter saves the form. Escape closes the list and keeps the text |

An open list scrolls fully into view.

The towns are the postal towns of Posti's postal code file, downloaded 2026-12-30 (`src/domain/finnish-towns/towns.json`). Posti's terms ask that the terms and the download date go with the data, so keep the PDF beside the list. To update the list, run `npx tsx scripts/finnish-towns.ts <PCF file> <download date>`; the header of the script says where to get the file and the terms.

## Conflicts

A settings `409 STALE_VERSION` carries `detail: { changedFields, updatedBy, updatedAt }`: the API names of the fields somebody else changed, the display name of that person and the time. They come from the audit entries, so `updatedBy` and `updatedAt` are `null` when no entry explains the change (`src/domain/settings-conflict.ts`). Products, seasons, harvests, customers and reviews answer the same way.

An update of a location, payment method or order channel takes an optional `expectedUpdatedAt`, the `updatedAt` the client loaded. A payment method that was never saved has `"default"`. An update changes only the fields sent (#752).

## Fulfillment locations (`fulfillment_locations`)

- Type `PICKUP` or `DELIVERY_ORIGIN`; bilingual name and instructions; address; `active`; `isDefault` (one default per type — setting a new default clears the old and changes its `updatedAt`).
- The default location cannot be deleted; a location used by orders cannot be deleted (deactivate instead).
- The active default pickup location is what customers and staff see: on the reserve page, on the receipt and on the admin order page. Without one, the reserve page and receipt use the pickup fields on `shops`. The pickup time always comes from `shops` (`src/domain/pickup-details.ts`, #728).
- Orders store the location when they are created or change method: a snapshot for staff (`pickupLocationSnapshotJson`; `deliveryOriginSnapshotJson` is stored only, and the admin API does not send it) and, for pickup, the details in the order's language for the receipt and CSV (`pickupName`, `pickupAddress`, `pickupInstructions`, `pickupTime`). A later change in Settings does not touch existing orders.
- Create, update, and delete write one `settings.fulfillment_location.created|updated|deleted` audit (entity `fulfillment_location`, actor, before/after of the audited fields, plus `clearedDefaultIds` when a new default replaced another) in the same transaction; an update that changes nothing and a refused action write no audit.

## Payment methods (`shop_payment_methods`)

- Methods: `CASH`, `BANK_TRANSFER`, `MOBILEPAY`, `CARD`, `OTHER`, each with `enabled` and bilingual instructions. `merchantDetailsJson` is an old column: saved values stay, but the API neither sends nor changes it (#963).
- At least one method must stay enabled. A method cannot be deleted, only turned off (#793).
- Payments and refunds can only use an enabled method. Changes are audited.
- There is no payment gateway; methods describe how the customer pays outside the system.
- One sentence tells customers how they pay, made from the enabled methods by `paymentText` (`src/domain/payment-method-names.ts`, #1198): "You don’t need to pay anything in advance. You can pay in cash, by bank transfer or with MobilePay when you collect your berries or when we deliver them." `OTHER` is for staff and is never named. Settings, Payment methods shows it in both languages under "What customers read", from the boxes as they are ticked before a save. The website chat, How it works, the confirmation and the reservation page say it in every look. The notes to customers are still not shown anywhere ([#927](https://github.com/ttran1410/metsanilo-platform/issues/927)).

## Order channels (`order_sources`)

- Bilingual label, `key` unique per shop, `active`, `sortOrder` (used as the order-list sort rank). Listing or creating a channel first seeds the shop: a shop with no rows gets `DEFAULT_ORDER_SOURCES`; any other shop gets `WEBSITE` back when it is missing, so other deleted defaults stay deleted. Seeding writes no audit. `MANUAL` and `HISTORICAL` are kinds of order entry, not seeded channels.
- Creating a channel, or changing its key, to a key the shop already has returns 409 `CONFLICT` with a field error on `key`.
- The core key `WEBSITE` cannot be deleted, and Settings locks its key; a key used by orders cannot be deleted (deactivate instead). Both refusals return 409 `CONFLICT`.
- Create, update, and delete write one `settings.order_source.created|updated|deleted` audit (entity `order_source`, actor, before/after of the audited fields) in the same transaction; an update that changes nothing and a refused action write no audit.

## Storefront looks and themes (`/admin/theme`, `theme.manage`)

- A look is the layout, fonts and shapes of the shop; a theme is its colours. `STOREFRONT_LOOKS` (`src/domain/storefront-look-registry.ts`) lists every look with its own themes, the default first ([rules](../design/storefront/rules.md#building-a-look)). They are saved, published and restored together, because two looks can have a theme with the same key (#1140).
- `classic`, the shop before the redesign: `forest-harvest` (default), `nordic-ink`, `berry-season`, `arctic-mist`, `midnight-spruce`. It is never offered as a look. Its themes can be chosen while it is live; after that the way back to it is History.
- `sato` ("Sato"): `forest-harvest`. It draws every shop page, with the [reservation in steps](orders.md#reservation-in-steps-1141).
- A look marked `unfinished` can be chosen and tried, and publishing it is refused with 422 `VALIDATION_ERROR`. None is marked now.
- `shops.storefrontLook` and `shops.storefrontTheme` hold what customers see. Read them through `storefrontAppearance`: an unknown look gives `classic` and `forest-harvest`, an unknown theme the default of its look.
- A theme of another look, or `classic` while another look is live, is refused with 422 `VALIDATION_ERROR`.
- `GET /api/admin/storefront-theme` accepts `settings.read` or `theme.manage`; every change needs `theme.manage`.
- Version status: `DRAFT` → `PUBLISHED` → `SUPERSEDED`, or `DISCARDED`. At most one draft exists.
- Publish (`POST storefront-theme/drafts/[draftId]/publish`) takes the look and theme the person reviewed, `{ lookKey, themeKey }`, as saving a draft does. The current `PUBLISHED` becomes `SUPERSEDED`, the draft becomes `PUBLISHED`, both columns on `shops` are updated, audited — one transaction. When the draft is gone or holds another look or theme by now, it returns 409 `STALE_VERSION` and changes nothing (#809).
- The first publish also records the look and theme the shop had before as a `SUPERSEDED` version 0, without a publisher or a publish time, so it can be restored (#956).
- Discarding a draft and its audit entry are one transaction.
- Restore (rollback) re-publishes a previously `PUBLISHED`/`SUPERSEDED` version and discards any open draft.
- History shows the 12 most recent non-draft versions, each with the display name of who published it (`publishedByName`). `beforeRedesign` is the newest version of `classic`, however many came after it. Versions of a look that this release does not know are left out.

### Storefront page (#956, #1140)

- Storefront has the tabs Look and theme (`/admin/theme`), Photos (`/admin/media`) and History (`/admin/theme?view=history`). A person sees only the tabs they may open. No permission lets a person only look at themes: without `theme.manage` the page is closed.
- The page offers the new looks, an unfinished one marked "Not finished", and the themes of the shown look when it has more than one, so the five of `classic` while `classic` is shown. A look opens with the theme last tried in it, else the live one, else its default. With an unfinished look as the draft, Publish is off and the note says why.
- Choosing saves the draft at once and shows it in the preview: the shop's own front page in a frame, smaller, which cannot be used (`/fi?look-preview=<look>.<theme>`). A bar says what customers still see. Choosing the live look and theme discards the draft, as Discard does.
- With a draft, "Try in the shop" opens the shop in the draft; otherwise the button is "Open shop". See [trying a look](#trying-a-look-1140).
- After publishing, the message has Undo, which asks and then restores the theme that was live before. History offers "Go back" for every earlier version of another look or theme than the live one, and says when that discards a draft. The last line is always "The shop before the redesign", with the theme it last had.
- When a colleague changed the choice meanwhile, or an answer is lost, the page loads what is there now and says whether the theme is live.

### Trying a look (#1140)

- "Try in the shop" calls `POST /api/admin/storefront-theme/try` (`theme.manage`), which sets the cookie `metsanilo-try-look` until the browser closes. "Stop trying" in the bar calls `DELETE` on the same address. Why a cookie: [ADR-0026](../decisions/0026-staff-try-a-look-with-a-cookie.md).
- The cookie gives no right. On every shop page the server checks the session and `theme.manage` again (`src/app/[locale]/_shop/try-look.ts`). Signed out, without the right, with a first password, or when the check fails, the page shows the live shop. Customers have no such cookie, so nothing is checked for them.
- It shows the draft of that moment, so a new choice shows after loading the page again. It ends by itself when the draft is published or discarded.
- Every page, also a page that is not found, gets the bar with the name of the look and `noindex`. Reservations made there are real.
- `look-preview` in the address needs the same right and shows no bar. The old `?theme-preview=`, which worked for everybody, is gone.
