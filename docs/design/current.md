---
status: current
area: design
code:
  - src/app/globals.css
  - src/app/[locale]/_looks
  - src/app/[locale]/_shop
  - src/domain/storefront-looks.ts
  - src/app/admin/route-frame.tsx
  - src/app/admin/[...missing]
  - src/app/admin/error.tsx
  - src/app/admin/presentation.tsx
  - src/app/admin/ui/primitives.tsx
  - src/app/admin/ui/admin-row-action-menu.tsx
  - src/app/admin/ui/admin-controls.tsx
  - src/app/admin/ui/admin-controls.css
  - src/app/admin/ui/admin-calendar.tsx
  - src/app/admin/ui/calendar-limits.ts
  - src/app/phone-field.tsx
  - src/app/phone-countries.ts
  - src/app/country-list.tsx
  - src/app/phone-field.css
  - src/app/admin/ui/admin-messages.tsx
  - src/app/admin/ui/admin-connection-bar.tsx
  - src/app/admin/layout.tsx
  - src/app/admin/session-guard.css
  - src/app/admin/login
  - src/app/admin/profile
  - src/app/admin/menu.tsx
  - src/app/admin/navigation.tsx
  - src/app/admin/inbox
  - src/app/admin/search-everything.tsx
  - src/app/admin/shared/menu-visit.tsx
  - src/app/admin/shared/shop-location.ts
  - src/app/admin/shared/use-list-draft.ts
  - src/app/admin/ui/admin-menu.css
  - src/app/admin/ui/admin-font.ts
  - src/app/admin/orders/detail/customer-link.tsx
  - src/app/admin/orders/form
  - src/app/admin/orders/list/order-boards.css
  - src/app/admin/orders/list/order-day-board.tsx
  - src/app/admin/orders/list/packing-board.tsx
  - src/app/admin/orders/list/pickup-desk.tsx
  - src/app/admin/orders/list/deliveries.tsx
  - src/app/admin/orders/list/handover-panel.tsx
  - src/app/admin/orders/list/batch-packing-slip.tsx
  - src/app/admin/theme
  - src/domain/storefront-themes.ts
  - src/domain/storefront-look-registry.ts
  - .storybook/main.ts
  - .storybook/preview.ts
last_verified: 2027-01-01
---

# Design system (as implemented)

This page describes the UI the code ships today. Code wins over this page; if they differ, fix this page.
The admin follows the rules in [admin-redesign/](admin-redesign/README.md). The unbuilt target design of the storefront and of the shared token layers is in [../roadmap/redesign.md](../roadmap/redesign.md); do not treat it as current.

## Stack

| Concern | What the code uses |
|---|---|
| Styling | Tailwind v4 (`@import "tailwindcss"`) plus one global stylesheet, `src/app/globals.css` (~180 lines: tokens, forms and a few general admin rules). The shop's styles are in the folder of its look, `src/app/[locale]/_looks/<look>/` (`classic/themes.css` and `classic.css`, `sato/sato.css`), loaded only on shop pages ([rules](storefront/rules.md#building-a-look)). Admin screens have their own CSS file beside their code, and the shared parts are in `src/app/admin/ui/` |
| Fonts | The admin uses Inter through `next/font` (`ui/admin-font.ts`), fetched only when one is on the page. Everything else uses no web fonts: `--sans` = system stack (`-apple-system … Inter … Arial`); `--serif` = `"Iowan Old Style", Baskerville, Georgia, …` used for storefront display headings and some Admin state headings |
| Icons | `lucide-react` |
| Components | Plain React; no component library. Admin primitives in `src/app/admin/ui/` and `src/app/admin/presentation.tsx` |
| Stories | Storybook 10 (`@storybook/nextjs-vite`), stories glob `src/**/*.stories.*`, preview imports `globals.css`. No addons installed (the `a11y` parameter in `.storybook/preview.ts` has no effect). Not a required release check |

## Theme roots

| Root | Where set | Notes |
|---|---|---|
| `:root` | `globals.css` top | Legacy palette, semantic colours, form tokens, fonts, plus both `--ops-*` and `--admin-*` sets |
| `.storefront[data-theme="<key>"]` | Every page that `classic` draws, also the two not-found pages: `showLook` gives it the published theme, or the one that staff try, from `storefrontAppearance` in `src/domain/storefront-looks.ts` | Sets `--store-*` and overrides the legacy palette per theme |
| `.sato[data-theme="forest-harvest"]` | Every page that Sato draws (`_looks/sato/sato.css`) | Sets Sato's own `--sato-*` colours |
| `.admin-app[data-theme="operations"]` | `src/app/admin/route-frame.tsx` (`AdminRouteFrame`) | `data-theme="operations"` has no CSS selector of its own; styling hangs off `.admin-app` |
| `.ui-theme-swatch.storefront[data-theme]` | `src/app/admin/theme/storefront-theme.tsx` | Colour samples of a storefront theme in Admin, with the real theme variables. The preview (`.ui-theme-preview`) is a frame with the shop's own front page |

`body` defaults to `background: var(--cream)` and `font-family: var(--sans)`.

## Token families

The `:root` values are in `src/app/globals.css`; the `.storefront` and per-theme values are in `src/app/[locale]/_looks/classic/themes.css`.

| Family | Defined | Consumers | Notes |
|---|---|---|---|
| Legacy palette `--forest --moss --cream --paper --oat --berry --berry-soft --ink --muted --line --canvas --surface-muted --primary-soft` | `:root`; re-set by every storefront theme | Storefront and Admin selectors alike | Mixed roles (brand, selection, text). `--forest` is `#17372b` at root, `#14532d` in `forest-harvest` |
| Semantic `--focus --focus-inverse --success --error --error-surface --error-surface-text` | `:root`; `arctic-mist`/`midnight-spruce` override some | Global `:focus-visible` (3px outline, 3px offset), forms, notices | No warning/info tokens at root level |
| `--form-control-*`, `--form-field-gap`, `--form-textarea-min-height` | `:root` (56px controls); `.admin-app` overrides (`--ops-control-height` = 44px, 48px on mobile) | Native `input/select/textarea` styling under `.admin-app` and storefront forms | `midnight-spruce` overrides control colours |
| `--store-*` (canvas, surface, ink, muted, line, footer, on-primary, primary-soft, …) | `.storefront` (derived from legacy palette) and each `[data-theme]` | Storefront CSS and ~100 inline `var(--store-*)` uses in TSX | The only theme-aware family |
| `--admin-*` (canvas, ink, primary, accent, focus) | `:root` | General admin rules in `globals.css` | Intended "semantic" Admin set |
| `--ops-*` (canvas, ink, danger, control-height) | `:root` | General admin rules in `globals.css` | **Duplicates `--admin-*` with different values**: e.g. canvas `#f8fafc` vs `#f5f6f4`, ink `#0f172a` vs `#171a18` |
| `--ui-*` (surfaces, ink, lines, action, good/needs/blocked/new, product colours, text sizes, radii, spacing) | `.admin-app` in `ui/admin-controls.css` | Every admin screen | The values from [admin-redesign/rules.md](admin-redesign/rules.md#colour). `--ui-product-<name>` has one entry per value of `products.color` |

Rules for new code: on storefront surfaces use `--store-*` in `classic` and the look's own variables in another look (`--sato-*`), and `--ui-*` in Admin screens. Do not add new `--ops-*` or `--admin-*` consumers or new raw hex values in module CSS. Do not introduce `--sys-*`, `--space-*` or `--action-*`; those belong to the unbuilt redesign.

## Typography (actual)

- Base `body` size `1.0625rem`, system sans.
- Storefront display/section headings, prices, summary totals: `--serif`.
- Admin headings are mostly sans (`.admin-app section > h2`), with serif on state panels.
- 12 `text-transform: uppercase` rules remain in `_looks/classic/classic.css`, none in `globals.css`. Sato has its own sizes, all in `rem` and none under 17 px, and system fonts. Sentence case is the rule for new UI; see below.

## Storefront themes

The themes of the look `classic`. Keys and names are in `src/domain/storefront-look-registry.ts`, styled by `.storefront[data-theme=…]` in `src/app/[locale]/_looks/classic/themes.css`.

| Key | Label | Canvas | Brand (`--forest`) | Accent (`--berry`) |
|---|---|---|---|---|
| `forest-harvest` (default/fallback) | Forest harvest | `#f7f7f2` | `#14532d` | `#343a75` |
| `nordic-ink` | Nordic ink | `#ffffff` | `#111111` | `#111111` |
| `berry-season` | Berry season | `#fff8f4` | `#3f1e2c` | `#8b3f5c` |
| `arctic-mist` | Arctic mist | `#f3f7f8` | `#24596a` | `#506770` |
| `midnight-spruce` (dark) | Midnight spruce | `#101715` | `#a6c6b2` | `#d7aa63` |

Behind white text, use `--store-fill`, `--store-fill-hover` or `--store-accent-fill`, never `--forest`, `--moss` or `--berry`. They equal the brand and accent colours, except in Midnight spruce, where those are light and only for text (its fills are `#1f4a39`, `#2b6350` and `#7a5417`).

Storefront text reaches a contrast of 4.5 : 1 in every theme, also example text in fields and products that cannot be ordered; decorative marks and unavailable calendar days are exempt. `tests/storefront-theme-contrast.test.ts` checks it for `classic`, and `tests/storefront-sato-style.test.ts` checks Sato's colour pairs and text sizes. Colours of their own that a theme may have to change are variables in `.storefront`:

| Variable | Used for | Themes with their own value |
|---|---|---|
| `--store-action` | "Select" on a package | Midnight spruce |
| `--store-placeholder` | Example text in fields | Midnight spruce |
| `--store-hero-label`, `--store-hero-chip`, `--store-hero-highlight` | Small text at the top of the front page | Arctic mist |
| `--store-summary-label`, `--store-footer-note` | Labels in the summary bar, small print in the footer | Arctic mist |
| `--form-control-error-border` | Error text, the * on required fields and the border of invalid fields | Midnight spruce, which uses its own light `--error` |
| `--store-unavailable-opacity`, `--store-unavailable-picture-opacity`, `--store-unavailable-surface` | Products and packages that cannot be ordered: a muted card where only the picture is faded, and words that say why (#1092) | Midnight spruce, which fades the whole card to .8 |

Lifecycle (`storefront-themes.ts`, table `storefrontThemeVersions`, API `src/app/api/admin/storefront-theme/`): save draft → preview in Admin or [try it in the shop](../product/settings-and-themes.md#trying-a-look-1140) → publish → rollback to a previous version → discard draft. Every step writes an audit entry. Managed at `/admin/theme` (permission `theme.manage`), styled by `storefront.css`; Settings → Storefront links to it. `StorefrontTabs` joins it with Storefront photos. On a phone the publish button is fixed at the bottom, where the tabs of the portal are. Stories are under Admin / Storefront. The published look and theme are stored on `shops` and server-rendered.

## Admin primitives

Import from `src/app/admin/presentation.tsx` (it re-exports `ui/primitives.tsx`).

| Component | File | Use |
|---|---|---|
| `AdminRouteFrame` | `route-frame.tsx` | Every Admin page: shell, navigation, session guard, page-level permission check. Without the `permission` it says so and links to the first page the person can open. `title` puts the page's heading in the header row. `back` is the arrow before it; with `phoneOnly` a computer leaves it out |
| `AdminNotFound` | `[...missing]/not-found.tsx` | An admin address that does not exist: keeps the menu and links to the first page the person can open. `[...missing]/page.tsx` catches these addresses, because Next shows the root 404 for an address without a route. Not in `admin/`, where a copy made before signing in would be shown |
| `AdminError` | `error.tsx` | A page that failed on the server: "Try again", and the error's digest as the support ID, which is also in the server log. It has no menu, because each page builds its own frame |
| `AdminConfirmDialog` | `ui/primitives.tsx` | The only confirmation dialog (see rules); `blocked` hides the confirm button while the children explain what must happen first |
| `AdminDialog` | `ui/primitives.tsx` | A form or a choice about the page behind it (#946): title, body, main button at the bottom, close button. `busy` keeps it open during a request. `step` says which part of a longer form shows; another one opens at its title, which gets the focus (#1285). With a main button it asks before Escape, a click outside, the close button or Cancel drops changed values; the popup does nothing for that (#1110). A cancel button of the popup's own takes `close` from `actions`; `unsaved` is for values that are not in the fields shown now; `mustRead` is for what is shown once. A panel from the bottom on a phone |
| `useAdminDialogFocus` | `ui/primitives.tsx` | Focus trap/Escape/restore for bespoke dialogs and drawers. The focus starts on the control with `data-first-focus`, or else on the first one that shows; Tab skips hidden controls (#1289). Only the dialog opened last takes Escape and Tab |
| `AdminRowActionMenu` | `ui/admin-row-action-menu.tsx` | The "more actions" menu of a page, a row or a selection. It is a **More** button named by `label`, which opens on a click, and destructive items come last, apart from the others (#827). Arrow keys, Home and End move; Escape returns to the button. An item with `unavailable` stays in reach and shows why the record's state does not allow it; an action the person has no permission for is left out. `compact` shows only the dots, and `onOpenInstead` opens something else, such as the panel of the order page on a phone |

### Shared parts (#941)

In `ui/admin-controls.tsx`, with a story for every state under Admin / Controls. Every admin screen uses them. Their rules outrank the general `.admin-app input` and `label` rules that `globals.css` still has.

| Component | Use |
|---|---|
| `AdminButton`, `AdminButtonLink` | `kind` main, second, quiet or danger; `size` small (30 px), medium (36) or large (44), all 44 px on touch screens and phones. `saving` shows "Saving…", keeps the width and the focus, and ignores clicks and Enter. Pass `saving={false}` when idle: only then does the button have room for "Saving…" |
| `AdminIconButton` | Icon only; `label` is its name on hover, on focus and to screen readers |
| `AdminField` | Label, optional mark, help, hint and error around one control. Spread its props on an `input`, `textarea` or `AdminSelect` |
| `AdminSelect` | Native select |
| `AdminCalendar` (`ui/admin-calendar.tsx`) | A first and a last day, within the `limits` of `ui/calendar-limits.ts`. Refused days are struck through, striped, or grey when they have passed, and pressing one says why ([rules](../product/availability.md#season-and-harvest-days-calendar-1246)). Stories are under Admin / Calendar |
| `PhoneField` (`src/app/phone-field.tsx`) | Every phone number (#1157): the country with its flag, then the number. Spread the props of `AdminField` on it. `home` is the country of a number without a code: `shopCountry()` in the admin. `value` is what `readPhone` reads, and changes only when somebody types or chooses. Its sizes and colours are the `--phone-*` values in `admin-controls.css`; the flags in `public/flags` come from country-flag-icons 1.6.22 (MIT) |
| `CountryList`, `Flag` (`src/app/country-list.tsx`) | The list of countries of `PhoneField` and of the shop's country in Settings: flag, name, code and a search. It opens with the chosen country marked. An open list scrolls fully into view (`.admin-app .phone-panel` in `admin-controls.css`) |
| `AdminSegmented` | One choice of two to four; radio buttons underneath, so arrow keys work |
| `AdminRadioCards` | One choice of a few, each on its own line, with an error when nothing is chosen; `text` explains a choice on a second line. The reasons to reject a review and to close a day, and the roles of a new user |
| `AdminBadge` | A state with an icon and a word; `vip` is for customer levels |
| `AdminProductName` | A product's name behind its colour; hollow dot without one. Pass litres as `amount`: in a narrow column only the name is shortened |
| `AdminHelp` | Info icon whose tooltip explains a word or a number, on hover, focus and tap |

### Menu, header and phone tabs (#944)

`AdminMenu` in `menu.tsx`, styled by `ui/admin-menu.css`; [rules.md](admin-redesign/rules.md#left-menu) says how it behaves. `adminNavigation` in `portal-auth.ts` lists the modules and shortcuts a person may open; one without a `group` is not in the left menu.

- Open or collapsed, and which shortcuts stay open, are kept in the browser. Under 1024 px the menu starts collapsed; under 640 px it becomes five tabs and a full-screen menu. Deliveries has no entry and marks Pickup desk.
- The shortcut you are on is highlighted instead of its module. The collapsed menu hides the shortcuts, so there the module's icon is highlighted.
- A page follows its address, as those on `AdminList` and Availability do, so a shortcut to another view of the same page works.
- The bell opens Notifications and has a blue dot while something is unread. **Search everything** (`search-everything.tsx`, ⌘K) shows results in groups by module, then pages by name; it covers the screen on a phone. Enter opens the first result, the arrow keys move between them (#961).
- A link in the menu, the header or search gets `onVisit()`; code that opens a page from there calls `visitFromMenu()`. That signal closes the phone menu, also when the link leads to the page you are on.
- While the phone menu is open, the header has only "Menu", search and notifications: the title, back arrow, logo and buttons of the page behind it are hidden (#989). The name at the bottom opens My profile and Sign out has its own button; the account menu, under the three dots, holds the rest.
- A header of 703 px or less, as on a tablet with the menu open, shows the search as an icon, so the title and the page's buttons keep their room (`@container ui-header`, #1228). The pages of one order and one product do so up to a window of 1199 px. The count beside Save changes may take a second line, and a page of one record with a save button then leaves out the bell, as on a phone. Check a new header button at 768 px with the menu open, with mouse and touch sizes.
- A bar fixed to the bottom of a page must sit above the phone tabs: add `--ui-tabs-height`, which is 0 on wider screens.

### List (#943)

`AdminList` in `ui/admin-list.tsx`, styled by `ui/admin-list.css`, with a story for every state under Admin / List. [rules.md](admin-redesign/rules.md#lists) says how a list behaves. Orders, Customers, Products, Reviews, Users, the audit log, Notifications, Review orders and the inbox use it.

| Part | Use |
|---|---|
| `AdminList` | Tabs with counts, search, filters, rows, selection bar and page buttons, with the loading, empty, no match and failed states. It fills the window, so only the rows and the preview scroll. A `wide` column is left out while the rows have less than 740 px; `wide: "tight"` only in a window from 1,100 px while the rows have less than 690 px, which is beside the preview, as Berries of the order list, so a customer can still be told apart beside the preview in a 1,100 px window (#938). Under 640 px it shows `phoneRow` instead of the columns, one filter button, and no selection. With `leadsAway` a row opens another page at once: no preview, and only screen readers hear the column names. The row of views scrolls the selected one into sight. Filters with `more` open from a More button. `phoneHref` opens the full page from a phone row, `phoneGroup` puts a heading such as the day above the first row of each group, and `elsewhere` offers matches outside the view. Leave out `search` when the server cannot search. `fixedPageSize` hides the choice of rows per page. `rowsOnly` shows the rows of a phone at every width, for a narrow list beside what it opens (#1203). With `selection.inRow` a choice in the row selects it, without checkboxes. A filter's `error` shows under its field in the panel. A filter with `groups` instead of `options` takes several choices as checkboxes and keeps them with commas between (#1167) |
| `AdminListPreview` | One row's facts, with its actions fixed at the bottom. It covers the page on a phone. `menu` puts a More menu after the title, for the actions that a phone has no row for (#1185). Opening a row with the keyboard, and always on a phone, moves the focus to its title (#1346); with a mouse the focus stays on the row (#959). Escape closes it and returns the focus to the row, or to the row now in its place |
| `AdminListState` | A whole area with nothing to show: icon, reason and next step. Also the page without access |
| `AdminListFailure` | A list that did not load: what is safe, "Copy support ID" when the answer had one, and "Try again" |
| `useAdminListAddress` | View, search, filters, sort, page, rows per page and open row, kept only in the address. Defaults stay out of it. Opening the preview adds a step, so Back closes it |
| `useAdminListData` | Loads the rows, drops answers for an older address, and keeps the last counts for the tabs. `reload` keeps the rows in view |
| `useOpenRecord` | The record of the preview. It stays the way it was while its own answer loads after it left the view |
| `AdminHeaderActions` | `ui/admin-header-actions.tsx`: a page's own button in the header row. On a phone it takes the place of New order; a main one is then **+ New** with its whole name for screen readers, and a second one keeps only its icon (#1117) |
| `AdminPager` | `ui/admin-list.tsx`: the page buttons of `AdminList`, also under a long report table |
| `AdminHeaderBack` | The same file: the arrow of a page with steps, which goes to the step before |
| `AdminHeading`, `AdminHeadingSlot` | The same file: the heading of a page that knows its title only after it has loaded. The page passes the slot as `heading` and, for one record, `back` to `AdminRouteFrame`; New order then makes room for the record's own buttons |

When the focused row leaves the list, as after a decision, or the selection bar goes, as after a bulk change, the focus moves to the row now in its place, or to the title of the empty list. A preview stays open when a step takes its row out of the view; when that step also takes its button away, the focus moves to the title of the preview (#984, #1015). A button that waits for its own change, and a page button that cannot turn the page now, is `aria-disabled`, never `disabled`, which drops the focus (#989).

### Order boards (#948)

Packing, pickup desk, deliveries and the packing slip, in `src/app/admin/orders/list/` and styled by `order-boards.css`, which also holds the slip's print styles. [orders.md](../product/orders.md#packing-pickup-desk-and-deliveries) says how they behave. Stories: Packing, PickupDesk and Deliveries in `ui/admin-orders.stories.tsx`.

The customer's message (#1156) is in `customer-message.tsx`: `CustomerMessageMark` in a row of the list, `CustomerMessageLines` on a card, and `customerMessage()` for the whole text. Its icon is `message-square-text`; `message-square` sends a text message. Stories: MessageFromCustomer in `ui/admin-order-page.stories.tsx`, and the boards.

When the focused card leaves its packing column, the focus moves to the step of the card now in its place, or to the title of the empty column.

### Order forms (#947)

New order, Edit order and Record a past order, in `src/app/admin/orders/form/` and styled by `order-form.css`. [orders.md](../product/orders.md#order-forms) says how they behave. Stories are under Admin / Order forms.

| Part | Use |
|---|---|
| `OrderFormPage` | Sections beside a summary that stays in view; under 640 px one section at a time with the total and the button at the bottom. `unsaved` makes it ask before a link or Back drops what was entered. `note` stands above the form |
| `Choices` | Large radio choices with a second line, such as a day with its litres |
| `SummaryRows` | Facts of the order; `old` shows what a change replaces |
| `StockNote` | The server's answer for the chosen berries and day, green only when they fit |
| `CustomerFields` | The contact fields, which suggest saved customers below the field somebody writes in (#1174). On a phone the list stands between the fields and covers none. `linkOnly` is for a past order, `keepsCustomer` for Edit order, where nobody takes the customer off |
| `CustomerAbout` | Below the name in the three order forms (#1176, #1178). The question who is ordering, or what saving will do: a warning note with one button per answer, stacked on a phone; it stays in the page so a screen reader hears it (`QuestionBox` in `question-box.tsx`, which the order page uses too for a website order, `detail/who-is-ordering.tsx`, #1177). Then which of the customer's names goes on the order: segmented, or `Choices` on a phone and for more than three names |
| `ChangeCustomerDialog` | On the order page (`detail/change-customer-dialog.tsx`, #1178). It shares the customer search with `CustomerFields` (`form/saved-customer-search.tsx`) |

### Customer's link (#1219)

In `src/app/admin/orders/detail/customer-link.tsx`. [orders.md](../product/orders.md#the-card-on-the-order-1219) says how it behaves.

| Part | Use |
|---|---|
| `CustomerLinkCard` | The card on the order page |
| `LinkMessageDialog` | The ready message with the link. It draws `ReadyMessage` of `contact-customer.tsx` with `page`, which puts the address where staff see `[linkki]` |
| `AskForReviewDialog` | The same window from a customer's page. `reviewCell` in `customer-cards.tsx` draws the Review column |
| `overPage` (`contact-customer.tsx`) | Puts a dialog of a card outside the page, so that the page's styles do not reach it |

### Dashboard (#949)

In `src/app/admin/dashboard/`, styled by `dashboard.css`. [reports-and-dashboard.md](../product/reports-and-dashboard.md#dashboard-getdashboard-get-apiadmindashboard) says what each card counts. Stories are under Admin / Dashboard. From 1100 × 640 px everything fits the window, and a long list scrolls in its card; smaller windows scroll the page. Under 640 px, "Needs you now" shows four rows of any kind (waiting list, inbox, orders, then "Nobody watches today") until "Show all", and the week is left out. A finished day turns "Needs you now" green, with `AdminListState` in it (#1116).

### Availability (#950)

In `src/app/admin/availability/`, styled by `availability.css`. [availability.md](../product/availability.md#availability-page-adminavailability-950) says how it behaves. Stories are under Admin / Availability. The week is a grid with one tab stop: arrow keys choose a cell, and Tab goes on to the day beside it. Under 900 px the day stands under the week; under 640 px the page shows one day, a berry opens from the bottom, and the plan is a page of its own.

### Customers (#951)

In `src/app/admin/customers/`, styled by `customers.css`; the page of one customer reuses the cards of the order page (`order-page.css`). [customers.md](../product/customers.md#screens-admincustomers-951) says how it behaves. `LevelBadge` shows VIP and Regular with the rule in its tooltip, and `DataEndBadge` how long the data is still kept. `usePersonalData` (`personal-data.tsx`) holds the dialogs to confirm a contact, hold, release and erase, for the customer's page and the Data ends soon preview. `useListDraft` (`src/app/admin/shared/use-list-draft.ts`) keeps unsaved text in a list preview and asks before it is lost; Reviews uses it too. The note is `RecordNote` (`src/app/admin/shared/record-note.tsx`), which Pickers shares: each area gives it its own save and load, and it handles a note somebody else saved first. Stories are under Admin / Customers.

### Pickers (#1185)

In `src/app/admin/pickers/`. It is built from the parts of Customers and imports `customers.css` for them; `pickers.css` holds only the Can come choices, the age question of the form and the list of names in the dialog for old pickers (`old-pickers.tsx`, #1187). [pickers.md](../product/pickers.md) says how it behaves.

Trips (`trips/`, #1189) uses the layout, panel, figures and form dialogs of [Seasons](#seasons-954) and imports `seasons.css`; `trips.css` holds only the list of pickers on a trip. Stories are under Admin / Trips.

To pay (`to-pay/`, #1191) is an `AdminList` with a sum in its foot (`sum`). `purchase-dialogs.tsx` holds Record litres, New purchase, Mark as paid and Cancel this record. They use `FormDialog` of Seasons, with `destructive` for a red button, and `AdminDialogSum`, the large sum that the payment dialogs of orders have too.

### Inbox (#1203)

In `src/app/admin/inbox/`, styled by `inbox.css`. [inbox.md](../product/inbox.md#the-screen-admininbox-1203) says how it behaves. `InboxWorkspace` is an `AdminList` with `rowsOnly`, 330 px wide, beside the conversation and the customer. `use-inbox.ts` does all the asking. The customer's messages are white and at the left, staff's are green and at the right, and notes are yellow and say "only staff see it". Reply, Note and Call are an `AdminSegmented` above the writing box, which is yellow for a note and a call. "Who is writing?" is the `QuestionBox` of the order forms, and an answer the customer has not seen is a yellow note above the writing box (#1205). A row of somebody who is late has a clock and a soft mark behind its words (`data-late`, #1438). `conversation-orders.tsx` holds the orders in the customer's part and the dialog Link an order, and `ConversationRows` in `orders/detail/order-cards.tsx` is the row Website chat on an order and a customer (#1204). `waiting-card.tsx` holds the card Waiting list, with the badge of the list itself, and the grey lines between the messages, which are centred and no bubble. A question about the same number is a yellow note with Same person and Somebody else, here and in the part Conversation of the list's preview (#1207). On a phone the open conversation covers the page and its tabs, so it shows "No connection" itself (`useLostConnection`).

**Bot answers** (#1206) is in `inbox/bot-answers/`, an `AdminList` with its preview, styled by `bot-answers.css`. `Say` shows what customers read in a grey box, with the words of the chat window (`_shop/chat-words.ts`) but in the admin's look. One dialog serves every kind of answer.

### Products (#952)

In `src/app/admin/products/`, styled by `products.css`; the page of one product reuses the section menu, save area and messages of Settings (`settings.css`). Between 640 and 767 px, and up to 911 px with the menu open, that section menu stands above the cards, so they get the whole width (#1231). In a card under 480 px the table of packages leaves out the volume, as on a phone; what still does not fit scrolls inside `.ui-product-table`. [catalog-and-media.md](../product/catalog-and-media.md#screens-adminproducts-952) says how it behaves. `ProductMark` shows the product's colour on a tinted square. `LeaveDialog` (`src/app/admin/shared/leave-dialog.tsx`) asks before unsaved changes are lost; Settings and Users use it too. Its harvest panel uses the parts of [Seasons](#seasons-954). Stories are under Admin / Catalog.

### Reviews (#955)

In `src/app/admin/reviews/`, styled by `reviews.css`. [reviews.md](../product/reviews.md#admin-list) says how it behaves. `review-dialogs.tsx` holds every dialog, and `ReviewForm` in it keeps what was typed after a refusal and moves the focus to the first wrong field. `AddReviewDialog` with `answer` is **Add their answer** on an order, where `BuyerField` without `onChange` shows a fixed buyer. An `AdminList` whose view is empty because the work is finished passes `empty.done` for the green check. Stories are under Admin / Reviews.

### Users (#958)

In `src/app/admin/users/`, styled by `users.css`. [access-control.md](../product/access-control.md#users-screen-adminusers-958) says how it behaves. `user-access.ts` has the role texts, the permission groups and the unsaved choice, and `user-dialogs.tsx` every form. The dialog with the first password is the one success that stays open, and only its buttons close it. Stories are under Admin / Users.

### Sign-in, password and My profile (#962)

In `src/app/admin/login/`, `change-password/` and `profile/`, styled by `auth.css`, `password-field.css` and `profile.css`. [access-control.md](../product/access-control.md#sign-in-password-and-profile-screens-962) says how they behave. `AuthFrame` is the page without a menu, for signing in and the first own password. `PasswordField` is a password with an eye button. `SessionGuard` (`session-guard.tsx`) shows its three messages (ends soon, may still be signed in, signed out) above everything, also above an open dialog. Stories are under Admin / Sign in and Admin / My profile.

### Audit log (#959)

In `src/app/admin/audit/`, styled by `audit.css`. [access-control.md](../product/access-control.md#audit-log-adminaudit) says how it behaves. `audit-words.ts` turns stored fields and values into words. A phone shows one change as two large boxes, and several as the table. Stories are under Admin / Audit log.

### Seasons (#954)

In `src/app/admin/seasons/`, styled by `seasons.css`. [availability.md](../product/availability.md#screens-adminseasons-954) says how it behaves. From 640 px only the rows of the list scroll, as in `AdminList`; under 900 px it shows about three (#1070). `season-panel.tsx` draws the timeline in the products' colours, `season-parts.tsx` has the states, steps, figures and the selling periods of a bar with their key, `season-dialogs.tsx` the forms, `season-setup.tsx` the three steps of a new season (#830), `sell-again-dialog.tsx` the form that sells a harvest again (#1248), and `harvest-litres.tsx` the litres fields; the product page uses the parts, forms, sell-again form and litres fields as well. The setup is an `AdminDialog` whose steps are a list of three bars with `aria-current="step"`; it reuses the calendar, the berry rows of **Add berries** (`BerryRow`) and `AdminRadioCards` for copy or empty, and keeps its main button in one place, so the focus stays on it from step to step. Their days are chosen with `AdminCalendar`; in a list of berries a button opens it under the row. `useDialogForm` keeps what was typed after a refusal and moves the focus to the first wrong field. Review orders (`reconciliation/`) is an `AdminList` that saves through `FormDialog`; [orders.md](../product/orders.md#season-links-srcdomainseason-reconciliationts-486) says how it behaves. Stories are under Admin / Seasons.

### Photos (#953)

In `src/app/admin/media/`, styled by `photos.css`. [catalog-and-media.md](../product/catalog-and-media.md#photos-in-the-admin-953) says how it behaves. `PhotoDialog` shows a photo beside its two texts, for a new photo, a new logo and a changed text; it fills the screen on a phone. `usePhoto` opens the chosen file and makes it smaller. `ShopPhotos` is the list of the shop's own pictures, on Storefront photos and in Settings. The place for more photos stands beside one photo, and beside two from 1360 pixels; otherwise it is below. Without a logo the list shows the leaf of the menu (`admin-brand-mark`), not `icon.svg`. Stories are under Admin / Catalog.

### Settings (#960)

In `src/app/admin/settings/`, styled by `settings.css`. [settings-and-themes.md](../product/settings-and-themes.md#settings-workspace-adminsettings) says how it behaves. Stories are under Admin / Settings. The section menu stands beside one card of blocks: what it is on the left, its fields on the right. The save button and the count of changes are in the header. The logo is a card of its own outside the form, because its dialog holds a form. Customer data is text only, in the same blocks (#1120). The days and times when staff answer are `answer-hours.tsx`, in the block "When we answer" (#1438).

### Messages (#942)

In `ui/admin-messages.tsx`, with stories under Admin / Messages. [rules.md](admin-redesign/rules.md#messages) says which situation gets which message.

| Part | Use |
|---|---|
| `showAdminToast(text, next?)` | Something worked. `next` is a link, or a step such as undoing it. Leaves after 10 seconds, waits while pointed at or focused, and stays when the page changes, because `src/app/admin/layout.tsx` renders it once for every admin page. A new toast replaces the old one |
| `AdminNote` | A message next to what it is about. `kind`: `information` stays closed in this browser until its text changes; `warning` comes back the next day; `blocking-warning` and `blocking-error` have no close button; `partial-failure` can be closed. Closed notes are kept as an ID and a hash of the text, never the text. `supportId` adds "Details" with the ID of the failed request |
| `useAdminCopy()` | Copies a text. A copy that failed is no success: it stays as the yellow `note` next to the button until a copy works (#1518) |
| `AdminSupportDetails`, `AdminCopySupportId` | The same "Details", and only its button, for a failure outside a note |
| `AdminConnectionBar` | In `AdminRouteFrame`, under the header, while the server cannot be reached. It appears when the browser goes offline or the menu's request, sent every 30 seconds, fails or is still unanswered when the next one is due. For a person who has none of the menu’s counts to read, the menu asks `/api/health` in place of that request. While the bar shows, it asks `/api/health` every 15 seconds. An error answer counts as connected |

Admin screens show success as a toast.

### Dates, times and the shop's place (#1157)

`shared/shop-location.ts` holds the shop's country, usual city and time zone for every admin screen. `AdminRouteFrame` reads them from `shops` and sets them before anything inside renders. Screens take today from `shopToday()`, the zone from `shopTimezone()`, the country of a phone number from `shopCountry()` and the city of a new delivery from `usualCity()`. All of them work only inside the frame, in client components. Server pages use `adminLocation()` in `portal-auth.ts`. Storybook and Vitest set Finland, Pori and Helsinki.

Admin is English-only. `window.confirm` is not used anywhere in `src/`.

## Storefront component locations

| Area | Files |
|---|---|
| Routes | `src/app/[locale]/page.tsx`, `reserve/`, `reviews/`, `reviews/write/`, `about/`, `how-it-works/`, `become-a-picker/`, `not-found.tsx`; `src/app/fi/`, `src/app/en/` and `src/app/not-found.tsx`. They load the data and draw it with `showLook`, which also [counts the opening](../product/overview.md#visit-counts-1252). An address without a route, such as `/en/abc`, gets the root `not-found.tsx`, in the language of the address (#1422). |
| Look and theme | `src/app/[locale]/_looks/`: `look.ts` (what a look must draw), `show-look.tsx`, `look-styles.tsx`; the list of looks is `src/domain/storefront-look-registry.ts`, the choice is in `src/domain/storefront-looks.ts`. The bar for staff who try a look: `_shop/trying-bar.tsx` |
| Shared by all looks | `src/app/[locale]/_shop/`: `load.ts`, `catalog.ts`, `days.ts`, `reservation-words.ts`, `send-reservation.ts`, `use-reservation-steps.ts` (new looks), `use-reservation.ts` (`classic`), `reserve-selection.ts`, `count-opening.ts`, `order-form-validation.ts`, `customer-form-validation.ts`, `contact-links.tsx`, `own-page.tsx` (the reservation's own page on the sent step, #1220), `review-form.tsx` with `review-form-validation.ts` and `review-words.ts` (new looks, and the page of an order in every look), `locale-document.tsx` |
| Pages of `classic` | `_looks/classic/`: `home-page.tsx` (includes `.harvest-band`), `reserve-page.tsx`, `reviews-page.tsx`, `info-page.tsx`, `legal-page.tsx`, `not-found-page.tsx`, `no-shop-page.tsx` |
| Reservation form of `classic` | `_looks/classic/`: `order-form.tsx`, `reservation-date-picker.tsx`, `customer-address-fields.tsx`, `field-error.tsx` |
| Other parts of `classic` | `_looks/classic/`: `product-gallery.tsx`, `mobile-nav.tsx`, `paused-notice.tsx` (home, reserve and a refused form while the web shop is paused), `reviews-hub.tsx`, `review-modal.tsx`, `highlight-reviews.tsx` |
| Sato | `_looks/sato/`: `home-page.tsx`, `reserve-page.tsx`, `frame.tsx`, `reservation.tsx` and its steps (`berry-list.tsx`, `day-step.tsx`, `details-step.tsx`, `sent-step.tsx` with `receipt.tsx`), `reviews-page.tsx` with `reviews-list.tsx`, `write-review-page.tsx`, `info-page.tsx`, `legal-page.tsx`, `not-found-page.tsx`, `no-shop-page.tsx` and `contact.tsx` (contact buttons and the messages of the shop) |
| Become a picker | `_shop/picker-sign-up.tsx` (page text and form, shared) and `_shop/picker-words.ts`; each look gives its frame in `picker-page.tsx` |
| Private picker page | `picker/[token]/page.tsx` loads trips, `_shop/picker-own-page.tsx` draws the cards and answers in the look's `OwnPage` frame. Staff use `admin/pickers/picker-link.tsx` to prepare the message. |
| Private order page | `order/[token]/page.tsx`, `_shop/order-page.tsx` with `order-words.ts` (steps, facts and price; before the handover it loads again when the customer comes back), `_shop/cancel-request.tsx` (asking to cancel, #1221); each look gives its frame and class names in `order-page.tsx` (Sato's form classes: `review-form-styles.ts`) |
| Waiting list of a full day or any new day | The steps `wait` and `waiting` of `_shop/use-reservation-steps.ts`, words in `_shop/waiting-words.ts`; Sato draws them in `wait-step.tsx` and `days.tsx` (#1196), with the button for any new day in `berry-card.tsx` and `berry-list.tsx` (#1209). Not in `classic` |
| Text of the privacy notice and Cookies | `src/app/privacy-notice.tsx`, `src/app/cookies-page.tsx`; the look gives the page frame, the section and the class names |
| Copy and formatting | `src/lib/i18n.ts` (fi/en strings), `src/lib/format.ts` |

## Storybook

Admin stories live in `src/app/admin/ui/*.stories.tsx` (audit, auth, availability, calendar, catalog, controls, customers, list, messages, order forms, order page, orders, profile, reviews, settings, shell, users) and `src/app/admin/dashboard/dashboard.stories.tsx`. Most cover loading, empty, error, filtered, read-only/permission-limited, success and conflict states. There are no storefront stories. Run `npm run storybook` or `npm run build-storybook`.

## Rules to enforce in review

### Admin permission display (UI only)

Admin pages treat missing permissions the same way (#455).
- Hide actions the user cannot use: buttons, menu items, and links that start an operation. Don't render them disabled, and don't explain them only in a `title` tooltip (touch and keyboard users never see it).
- Keep forms visible but read-only, with one note at the top (`AdminNote`, or `.ui-settings-view-only` in Settings and product sections) naming the missing permission through `permissionLabel`.
- When the user can do their part but a step depends on someone else's permission, show a short explanation in place of the button (as the order page does for a missing delivery fee).
- If hiding actions leaves a section or toolbar empty, hide it too.
- The server still enforces every permission; this rule only covers what the UI shows.

### Confirmation dialogs

- On a computer the cancel button of every popup stands at the left edge.
- Every confirmation uses `AdminConfirmDialog`; a question with two ways on, such as pay first or pay later, uses `AdminDialog`. No `window.confirm`, no one-off modal markup. Bespoke dialogs/drawers that are not confirmations use `useAdminDialogFocus`.
- Anatomy: title (the decision in plain words) → description (immediate consequence) → optional minimal children (reason/impact field) → footer with Cancel (secondary) and a verb-specific confirm label.
- Confirm label names the action: `Publish`, `Archive product`, `Revoke sessions`, `Confirm pickup`. Never `OK`; avoid the default `Confirm`.
- Pass `destructive` for archive, anonymize, revoke, delete; the description must name the record and the consequence.
- Behaviour the component provides and callers must not break: `role="alertdialog"`, `aria-modal`, labelled title/description, focus on the first focusable element (Cancel unless children add a field), focus trap, Escape and backdrop dismiss when not busy, a panel from the bottom under 640 px, focus returns to the trigger, buttons disabled with a progress label while `onConfirm` runs.
- Don't add a second confirmation after the dialog unless the risk or dependency result changed.

### Copy and content

- Sentence case for navigation, labels, buttons, badges, table headers and metadata. Don't add new `text-transform: uppercase`. Keep legal names, customer-authored text and log status codes as authored.
- Button labels describe the result ("Save changes", not "Submit"); success feedback mirrors it ("Order confirmed").
- Storefront uses reservation-request wording: `Lähetä varauspyyntö` / `Send reservation request` (`src/lib/i18n.ts`). Don't use Tilaa/Osta/Order now/Place order for the submit path.
- Persisted status codes stay unchanged in data and APIs; translate labels at presentation time.
- The admin writes litres as it writes money, in Finnish style: `1 400 L` beside `1 978 €`, `2,5 L` beside `37,50 €`. Use `orderLitres` and `orderMoney`. The storefront follows the customer's language.
- Seasons shows English names, with a season's Finnish name beside its heading. Review orders, New order and season filters write a product or season as English with Finnish in brackets, once when both are the same: "Raspberry (Vadelma)". Use `bilingualName`, `formatRange` and `litres` from `src/app/admin/seasons/season-model.ts`, and `formatStorefrontDate(date, "en")` for one date. URLs, API values and CSV files keep ISO dates and IDs (#829).
- Never show stack traces, database keys or protected identifiers in UI errors.

### Colour, icons, motion

- Semantic colour is always paired with text (and an icon or shape where useful). Never communicate state by hue alone. `AdminBadge` already does this.
- Don't create muted text by putting `opacity` on a container; use a muted colour token on the text.
- New interface icons come from `lucide-react`. No emoji, text arrows or CSS-drawn icons in chrome; customer-authored emoji stays as content. Icon-only buttons need an accessible name.
- Honour `prefers-reduced-motion` (see `globals.css` and `_looks/classic/classic.css`); animate transform/opacity only.

### Accessibility baseline (WCAG 2.2 AA target)

- Visible focus: global `:focus-visible` 3px outline with 3px offset; use `--focus-inverse` on dark surfaces. Don't remove it.
- Semantic HTML and native controls; visible labels (placeholder never replaces a label); explicit table headers or caption.
- Errors: `aria-invalid` on the control, `aria-describedby` to help/error text, error right after the affected control, error summary on submit. In Admin, `aria-invalid="true"` alone gives an input, select or textarea the error border and background, also on hover and focus; focus keeps its ring.
- Async status announced through a live region without stealing focus for routine success.
- Touch targets ≥ 44px; dense 36px controls only on fine-pointer desktop and never as the only route to a critical action.
- No horizontal page scrolling; a wide table may scroll inside a labelled region.

### Supported viewports

Check changed UI at these sizes, plus 200% text zoom:

| Surface | Viewports |
|---|---|
| Storefront | 320×700, 390×844, 768×1024, 1440×900 |
| Admin | 390×844, 768×1024, 1280×720, 1440×900 |

### Reports (#957)

In `src/app/admin/reports/`, styled by `reports.css`. [reports-and-dashboard.md](../product/reports-and-dashboard.md#screen-adminreports-957) says how it behaves. From 900 px the figures, the bars and the table by berry fill the window, and the page scrolls to the rest. `report-parts.tsx` has the figures, the bars and the tables, and `period-dialog.tsx` the period and, on a phone, every filter. Stories are under Admin / Reports.

### Preserve

- Finnish routes, `fi-FI` price/date formatting, and the English locale switch.
- Availability, package price, volume, pickup, payment and confirmation terms close to the reserve action.
- The Metsänilo mark and spruce identity; render the wordmark as an asset or natural-case text.
- `lucide-react` as the interface icon family.
- Shared field validation, error summaries, visible labels, minimum touch targets.
- Permission-aware UI, stable status codes, audit trails, version conflicts, destructive confirmation.
- Admin lifecycle concept (message → crate → handover).
- Compact Orders rows, Availability seven-day comparison and window totals, period-first Reports filters, master-detail in Products, Customers and Users.
- Expressive colour lives in product photography and customer review content.

## Known gaps (not yet fixed)

- `--ops-*` and `--admin-*` duplicate each other with different values; move what still uses them to `--ui-*`.
- Home hero copy (`_looks/classic/home-page.tsx`) says "Tilaa … / Order …", which conflicts with reservation-request wording.
- Storybook has no a11y addon and no storefront stories.
