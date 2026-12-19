---
status: future
area: design
code:
  - src/app/globals.css
  - src/app/admin/ui/primitives.tsx
  - src/app/admin/navigation.tsx
  - src/domain/storefront-themes.ts
  - src/app/[locale]/page.tsx
last_verified: 2026-12-19
---

# Target redesign

Not implemented. The current system is described in [../design/current.md](../design/current.md).

Condensed from the proposed `DESIGN.md` (draft 1.0, 2026-08-30). Items already shipped (five storefront themes with draft/preview/publish/rollback, notifications inbox, `AdminConfirmDialog` replacing `window.confirm`, Harvest band on the home page) were removed. Business rules stay in `docs/domain/` and code; this page covers only visual and interaction targets.

## Goals

- Frontstore: Finnish-first, mobile-first seasonal commerce. Admin: compact operations workspace. They share behaviour, semantics and accessibility, but not one visual theme.
- Priority order: comprehension → task completion and accessibility → useful density → domain trust → brand restraint → delight.
- Main structural problem to fix: storefront, Admin shell, module styles and two duplicate Admin token sets live in one `globals.css`. A token-only recolour would keep that coupling.

## 1. Token architecture

Four layers, applied at explicit roots (`.storefront[data-theme]`, `.admin-app[data-theme="operations"]`). Global selectors hold resets, accessible defaults and shared state only, no brand colours.

| Layer | Prefix | Varies by surface/theme |
|---|---|---|
| System | `--sys-*` (neutrals, type, spacing, motion, focus, state) | No |
| Surface | `--surface-*`, `--ink-*`, `--border-*` | Yes |
| Action | `--action-*` (primary, secondary, destructive, disabled, selected) | Yes, keeping contrast and meaning |
| Component | `--control-*`, `--table-*`, `--dialog-*` | Via documented variants only |

One token, one role (e.g. `--action-primary` must not also mean success, selected row and chart series). Replaces today's legacy palette + `--ops-*` + `--admin-*`.

**Shared neutral/semantic values**

| Token | Value | Token | Value |
|---|---|---|---|
| `--sys-white` | `#FFFFFF` | `--state-focus` | `#005FCC` |
| `--sys-black` | `#111111` | `--state-focus-inverse` | `#FFCC66` |
| `--ink-secondary` | `rgb(17 17 17 / 68%)` | `--state-success` | `#18794E` |
| `--ink-operational-muted` | `rgb(17 17 17 / 56%)` | `--state-warning` | `#8A5A00` |
| `--border-subtle` / `-strong` | 12% / 20% black | `--state-danger` | `#B42318` |
| `--fill-hover` / `--fill-pressed` | 5% / 9% black | `--state-info` | `#175CD3` |

**Spacing** (4px base, 8px rhythm): `--space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-6` 24, `-8` 32, `-12` 48 (mobile chapter), `-20` 80 (desktop chapter). Radius: 8px controls, 12px panels, 16px only for large storefront media; pills only for tags/status/filters. Shadows only for real elevation (dialogs, menus, drawers, sticky trays, drag previews).

**Storefront theme contract** (`forest-harvest` default): `--surface-canvas #F7F7F2`, `--surface-panel #FFFFFF`, `--surface-chapter #EEF2EC`, `--ink-primary #17201B`, `--brand-primary #14532D`, `--brand-on-primary #FFFFFF`, `--theme-seasonal #343A75`, `--theme-media-placeholder #EDEDED`. Every theme must supply canvas/panel/chapter surfaces, primary/secondary/inverse ink, brand + on-brand, one optional seasonal colour, media placeholder and scrim, accessible hover/pressed/focus/disabled mappings, and an image crop/fallback policy. A theme may change colour, media treatment and chapter contrast; never behaviour, state meaning, control geometry, focus, type accessibility or information order. Brand spruce is not the success colour.

**Admin operations values**: `--surface-canvas #F6F6F6`, `--surface-panel #FFFFFF`, `--surface-recessed #EFEFEF`, `--ink-primary #111111`, `--ink-muted rgb(17 17 17 / 56%)`, `--action-primary #17372B`, `--action-selected rgb(23 55 43 / 9%)`. Admin never takes the seasonal storefront theme.

## 2. Typography

Semantic roles: `--font-display` (storefront headings only), `--font-ui` (body, forms, Admin), `--font-data` (= UI with tabular numerals). The family is **not locked**; two directions must be tested with 5–8 Finnish storefront users and 3–5 Admin operators on comprehension, trust, completion time, errors and accessibility:

| Direction | Storefront | Admin |
|---|---|---|
| A. Finnish civic harvest | Finlandica Headline (H1/H2) + Source Sans 3 | Source Sans 3 |
| B. Nordic commerce utility | Inter Variable | Inter Variable |

Both drop the current editorial serif (`--serif`) and load fonts properly (e.g. `next/font`).

| Role | Storefront | Admin |
|---|---|---|
| Display | `clamp(2.5rem, 10vw, 4.75rem)`, 500–600, lh 1.02 | — |
| Page title | `clamp(2rem, 7vw, 3.5rem)`, 550 | `clamp(1.5rem, 3vw, 2rem)`, 600 |
| Section title | `clamp(1.5rem, 5vw, 2.25rem)`, 550 | `1.125rem`, 600 |
| Body | `1rem`, lh 1.55 | `0.9375rem`, lh 1.45 |
| Label/control | `0.9375rem`, 500 | `0.8125rem`, 500–600 |
| Data/meta | `0.8125rem`, tabular | `0.75rem`, tabular |

No CSS uppercase transforms.

## 3. Component targets

**Buttons**: variants primary / secondary / quiet / destructive (filled danger only in the final confirmation) / disabled with nearby reason. Heights: storefront 52px; Admin compact 36 (toolbars, rows, never primary or touch), default 40, prominent 44, touch 48. Action budget per region: one primary, at most two visible secondaries, the rest in a labelled More menu; never repeat a header action in the first card.

**Icons**: Lucide only, one registry mapping each action to one icon. Sizes 16 (inline), 18–20 (buttons/fields), 24 (empty states), stroke 1.75. Icon-only buttons only for universal repeated controls, with accessible name and tooltip. Destructive row actions go in the More menu.

**Fields**: storefront 52px / Admin 40px desktop, 48px mobile; radius 8; label 15/13px; field gap 8/6; group gap 24/16; textarea min 120/104. All states (rest, hover, focus, filled, invalid, disabled, read-only, loading). Group with headings and spacing, not nested cards. Units attached to values. Long Admin editors: persistent section navigation and a sticky action bar showing dirty/saving/saved/conflict.

**Save behaviour**: autosave preferences (sidebar, density, columns, saved filters, locale) and versioned content drafts (never auto-publish); notification read state optimistic. Explicit save or confirmation for product, price, availability, capacity, order, payment, refund, fulfillment, customer merge/anonymize, roles, permissions, settings, publication. Explicit-save editors expose Unsaved / Saving / Saved / Failed / Conflict, preserve input on failure, and warn before losing unsaved business data.

**Feedback**: field error → inline notice → page banner → toast (≥ 5s, pauses on hover/focus, never the only evidence of an order, payment, permission or destructive result) → dialog. Errors say what failed, what is unchanged, and what to do next.

**Overlays**: dialog for short decisions, drawer/inspector for record context, full-height sheet on mobile; Escape closes unless input would be lost; primary action never covers content; safe-area padding.

**Region states**: every data surface defines loading (stable placeholder), empty (why + next permitted action), error (what failed, correlation ID, retry), permission (what is visible, what is not). Keep them inside the region, not a generic centred card.

**Tables**: visible title/caption; toolbar order search → saved view/status → filters → sort → density → export/overflow, active filters shown as removable chips with "Clear filters"; sticky headers; selection first column, row actions last via one More button; tabular numerals; filters/sort/page in the URL; hide pagination when empty or one page; row dividers instead of per-row cards; on mobile, labelled record cards with defined primary value, facts, status and next action.

**Destructive actions**: hard delete only after a server dependency check, a dedicated high-risk permission, impact preview, typed reference, reason, final confirmation and tombstone audit. No bulk permanent delete for orders or customers. Default to archive/anonymize until Legal approves retention periods.

## 4. Storefront targets

- **Composition**: trust → available product → reservation. One reservation action per viewport; available products first, unavailable ones collapsed into one "Coming later" note.
- **Reserve flow**: progressive stages Product → Fulfillment → Contact → Review → Result. Sticky summary only if it covers nothing. Result replaces the form with a focused confirmation (reference, pending status, next step). SMS/WhatsApp are secondary actions after the web path.
- **Media**: real harvest photography; reserve aspect ratio (4:5 or 1:1 mobile, 4:5–3:2 desktop); one neutral placeholder with product name; no autoplay carousel; lazy-load below-the-fold media.
- **Harvest band** (exists): limit to three real facts (Poimittu / Nouto / Jäljellä), one line, tabular numerals, one seasonal edge; hide unsupported facts, never invent scarcity.
- **Pages**: How it works = four linkable steps + one reserve action; Reviews = rating summary, verification note, single-column list, no carousel; About = specific Satakunta story with captioned real photos; Privacy = narrow measure, anchors, updated date, no promotional modules; Not found = stays in locale, links Home (and Reserve only when selling).

## 5. Admin targets

- **Visual direction**: neutral canvas, white work surfaces, sans-serif only, compact rows, restrained spruce selection. No cream canvas, serif headings or storefront-style cards.
- **Shell**: header (search, alerts, account, storefront link); rail 232px expanded / 64px collapsed / mobile drawer ≤ 320px; 40px rows (48 mobile); Lucide 18px; active = `aria-current="page"` + 3px start-edge marker + subtle fill (not a dark pill); groups Operations / Catalog and customers / Administration in sentence case; only the module list scrolls; utilities in a separate footer; drawer closes after navigation and returns focus.
- **Density**: row padding 12–16px (8–12 for audit); use full viewport width; no clipped tab rails (wrap, disclose or overflow menu); at 390px the first viewport shows module, scope and primary work, not a KPI strip.
- **Mobile support levels**: full task completion for Orders, Pickup, Packing, Availability; core tasks for Overview, Products, Customers, Reviews, Reports, Notifications; desktop-first (readable, safe triage) for Settings, Users, Audit.
- **Module refinements**:
  - Overview: attention queue first; drop the big editorial headline.
  - Orders: saved views without clipped rails; labelled mobile cards; full-height inspector.
  - Availability: explicit "Edit capacity"; quick increments only with preview and undo; history non-interactive.
  - Products: list first; one "New product" action (AC-UI-002: exactly one visible create action, works with 50+ products); per-product readiness state (Ready to sell, Draft, Missing Finnish copy, Missing package, Outside season, Hidden, Archived); persistent section nav instead of scrolling tabs; sticky Save with dirty state; dedicated editor page on mobile.
  - Customers, Reviews, Audit, Users: replace four-card KPI strips with saved views or filter counts.
  - Users: searchable permission groups, inherited vs override comparison, reviewed diff before save.
  - Audit: correlation ID and before/after in a drawer.
  - Reports: show applied range and last refresh; exports follow visible filters; drill-down from aggregates.
  - Settings: section navigation, scoped save, impact text.

## 6. Migration phases

| # | Phase | Exit condition |
|---|---|---|
| 1 | Inventory token consumers, raw colours, stories, destructive paths | Every visual role maps to a target token or explicit exception |
| 2 | Prototype typography A vs B with target users | Direction chosen on evidence |
| 3 | Shared foundation (type, spacing, focus, icons, buttons, fields, feedback, status, overlays, tables) | Foundation Storybook gallery passes all states, no brand coupling |
| 4 | Split CSS into foundation / storefront theme / Admin theme / module layers; remove `--ops-*` duplicates | Changing storefront theme cannot restyle Admin |
| 5 | Storefront mobile path (nav, home, reserve, result, footer, FI/EN) | Valid reservation at 390px in both locales, no overflow |
| 6 | Admin shell (login, header, rail/drawer, page header, toolbar, inspector) | Global vs module actions clear on desktop and mobile |
| 7 | Orders, Pickup, Packing, Availability | Each completes at 390px with domain/audit safeguards |
| 8 | Remaining modules | All cover loading, empty, error, permission, conflict, success |
| 9 | Hardening | No uncontrolled raw tokens, broken stories or console errors |

Migrate per consumer, never by a global token find-and-replace. Every story must cover rest/hover/pressed/focus/disabled/loading, empty/error/success/warning/conflict/permission, long Finnish strings, dialog focus restore, mobile card transformation and 200% zoom. Add a theme contract test proving a storefront theme changes appearance only.

## Open decisions

| Decision | Default until approved | Approver |
|---|---|---|
| Final typography/palette | Test A and B; don't lock | Product owner, on prototype evidence |
| Data retention periods | Archive/anonymize; block unsafe hard delete | Legal/Business |
| Consumer contract wording | Submission = pending reservation request | Finnish legal review |
| Admin Finnish/Vietnamese | English only, strings externalizable | Future i18n release |
| Dark mode for Admin | Out of scope | Product decision |
| MFA, invoices | Not part of the redesign (see `docs/decisions/0003-mfa-not-current-release-gate.md`) | — |
