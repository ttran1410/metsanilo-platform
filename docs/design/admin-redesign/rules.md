---
status: current
area: design
code:
  - src/app/globals.css
  - src/app/admin/ui
  - src/app/admin/navigation.tsx
last_verified: 2026-12-31
---

# Admin redesign: design rules

The rules every admin screen follows. [README.md](README.md) says which screens exist and how to use this folder; [../current.md](../current.md) names the parts in the code.

## Principles

1. **The next step is obvious.** One main button per step. The list or page says what needs a person now.
2. **Everything for one decision fits one screen** at 1280 × 720, with the total and the main button in view.
3. **Learn it once.** Every list, form, message and dialog works the same in every module.
4. **Colour means something.** Grey is normal; a colour says that somebody must act, or that it worked.
5. **Hide what a person may not do.** Do not grey it out. The server still checks every permission.

## Colour

| Token | Value | Use |
|---|---|---|
| Canvas | `#F5F6F4` | Behind everything |
| Panel | `#FFFFFF` | Cards, tables, header, menu |
| Sunk | `#F0F2EF` | Table heads, grey button, segmented control |
| Ink | `#16201B` | Text |
| Quiet ink | `#56615B` | Labels, secondary text |
| Line | `#E2E6E2` | Dividers |
| Control line | `#89938D` | Borders of fields and choices |
| Action | `#17372B` (hover `#24503F`) | Main button |
| Selected | `#E6EEE9` | Current menu item, selected row or choice |
| Good | `#18794E` on `#E8F4ED` | Success, ready, paid |
| Needs you | `#855600` on `#FCF2DC` | Warning, unpaid, missing |
| Blocked | `#B42318` on `#FCEBE9` | Error, delete |
| New | `#175CD3` on `#E9F0FD` | New, information |
| Focus | `#005FCC` | Keyboard focus ring |

Berries keep one colour in every list, grid and chart, always next to their name: blueberry `#4451A3`, lingonberry `#A3233F`, raspberry `#D9568A`, cloudberry `#C9820F`. Other products take teal `#09A2BD`, green `#52824B`, brown `#622E17` or slate `#292D34`. A state always has an icon and a word, never colour alone.

Customer levels have a small badge after the name, in the customer list and the customer's profile, on computer and phone. The tooltip gives the rule with its current values.

| Badge | Icon | Look |
|---|---|---|
| VIP | Filled `star` | `#17372B` on `#E6EEE9`, thin green outline |
| Regular | `repeat` | Grey, like a neutral state |

A customer without a level has no badge.

## Type, shape and wording

| Item | Rule |
|---|---|
| Font | Inter, tabular numerals for numbers |
| Sizes | Key figure 26, page title 17–18, section title 15, text and tables 13.5, labels 12 px |
| Corners | 8 px controls, 10 px cards, 14 px dialogs |
| Spacing | 4, 8, 12, 16, 20 px |
| Shadow | Only on things that float: menus, dialogs, toasts |
| Case | Sentence case everywhere, no capitals for headings or badges |
| Dates, money, litres | `28 Dec`, `11.32`, `40 €`, `1 978 €`, `1 400 L`, `2,5 L`; never `2026-12-28` on screen |
| Words | Plain words for states ("Ready", never `READY`). Codes stay unchanged in the data |

## Buttons and icons

| Type | Use | Limit |
|---|---|---|
| Main (filled) | The next step on this screen | One per screen area |
| Second (outline) | Other useful actions | Two at most, then More |
| Quiet (text) | Cancel, links to related pages | Never next to another quiet one |
| Danger (red) | The last click in a confirmation | Only inside a dialog |

- Heights: 36 px standard, 30 px in table rows, at least 44 px on touch.
- While saving, the button keeps its place and says "Saving…". It is grey only when there is nothing to save; any other reason is written beside it.
- Lucide only, one icon per meaning: 16 px in buttons, 18 px in the header, line width 1.75.
- Button with text is the default. Icon only for repeated, well-known actions (edit, more, close, call, message, print, export, refresh), always with a name on hover and focus.
- Never: emoji as icons, arrows typed as text, two icons in one button.

## Messages

| Situation | Show as | Leaves by itself | Close button |
|---|---|---|---|
| Something worked | Dark toast at the bottom, plus the change on the page | **After 10 seconds**; waits while pointed at or focused | Yes |
| Information | Blue note next to the action | No | Yes. Closed once, it stays closed for that person until the text changes |
| Warning that can wait | Yellow note next to the thing | No, only when solved | Yes. Comes back the next day if not solved |
| Warning that blocks a step | Yellow note next to the step | No, only when solved | **No** |
| Error in one field | Red text under the field | When fixed | No |
| Form refused | Red note on top; typed values stay | When saved | **No** |
| Finished with some failures | Red note on top, naming what failed | No | Yes |
| System or connection problem | Bar under the header with "Try again" | When it works again | No |
| Cannot be undone | Dialog that says what happens | Only by choosing | – |

- Every error says what failed, what is still saved, and what to do next. The support ID is under "Details".
- After a lost connection, say that the result is not known, and that trying again is safe (only where an idempotency key makes it safe).
- A success that must be read, such as a one-time password, is a dialog, never a toast.
- Tooltips explain a word or how a number is counted, in one or two short sentences, on hover, focus and tap. Never hide an error, a missing permission or a required step in one.

## Lists

One list pattern for Orders, Customers, Products, Reviews, Users, Audit log and Notifications:

1. **Views**: tabs with a count, six at most.
2. **Search, then filters.** A filter in use is tinted. Search, filters, sort and page stay in the web address.
3. **Rows** 44 px: name first, numbers to the right, More last.
4. **Click a row**: side preview with facts and the next action. The full page is one more click.
5. **Select rows**: a bar with bulk actions above the page buttons.
6. **Pages** always at the bottom: "1–25 of 31 orders", 25, 50 or 100 rows, previous and next. No "Load more".

States: *loading* keeps the shape of the list in grey; *empty* says why and offers the next step; *no match* names the filters and clears them; *failed* keeps the rest of the page working and offers "Try again".

Seasons is not such a list: its few rows stand beside the open season, without search or pages, and scroll by themselves when there are many (#1070).

## Forms

- Fields on the left; the result and the save button on the right, both visible.
- Create and edit use the same form. Rare fields open from a link.
- One save button per screen, always in the same place, with "1 change not saved" beside it.
- Leaving with unsaved changes asks first. After a version conflict, say who changed what and offer to load the latest version.
- Only personal choices (menu, rows per page, filters) save by themselves. Products, prices, capacity, orders, payments, customers, permissions, settings and publishing always need a click on save or confirm. One exception, by the owner: − and + on one day's capacity save each press at once (#1166). The pressed button shows the loading circle and then a check, and "Saving…" and "Saved" stand under the litres. A typed amount still needs Save, also after − or +.

## Deleting

- Offer to archive, or to erase personal data, before deleting. Deleting an order or a product for good and erasing a customer each need their own permission (`orders.delete`, `catalog.product.delete`, `customers.anonymize`), and the server checks that nothing stops it. Deleting a review needs `reviews.moderate`, like the rest of the work on reviews.
- The dialog shows what will be lost. For an order it also asks for a reason and the order's number, and the server checks both. The deletion stays in the audit log, an order's with its reason, so the dialog asks people not to write customer details there.
- Orders and customers can never be deleted for good in bulk.

## Left menu

- Groups: Daily work, Catalog, Manage. Counts only where work is waiting.
- Sub-items: a screen or saved view that people open several times a day; five at most per module, one level deep. Orders: To confirm, Packing, Pickup desk, Unpaid, Waiting list. Inbox: Needs reply, Bot answers. Availability: Plan capacity. Customers: Possible duplicates, Data ends soon. Pickers: To decide, Trips. Products: Needs work.
- The menu follows the person's permissions, not only the role: a module shows when they can open its page. Plan capacity, Possible duplicates, Data ends soon and Unpaid also need the permission for that work. To confirm, Packing and Pickup desk show to everybody who can read orders, because the Orders list shows the same orders; the buttons in them show only with the permission for that action.
- Clicking the module's name opens its page, with the sub-items under it; on that page already, it closes and opens them. Pointing anywhere at the module shows the sub-items in a panel beside the menu, so nothing below moves. The arrow is a separate button that never leaves the page: clicking it, or Enter and Space, keeps them open under the module, and the same again closes them. Focus alone opens nothing. The panel waits about 150 ms before it opens and closes, stays while the pointer is in it, and closes with Escape.
- The module you are in shows its sub-items by itself. On a touch screen without a pointer, a tap on the arrow does what a click does.
- It collapses to icons; pointing at or focusing an icon shows its name and sub-items, and clicking the icon opens the page. Open or collapsed is remembered per browser.
- The number beside Orders is today's orders that are not finished, so it reaches zero.
- Inbox comes after Orders and shows once the website chat is on or the shop has a conversation. Its number is people who wait for a reply, never new messages (#1203). Bot answers has the number of questions the bot did not know, for people who may teach it. While the sub-items show under Inbox, its number stands only beside Needs reply (#1206).
- Storefront has the sub-items Photos and Look and theme, because each has its own permission.
- The account menu (My profile, Change password, View storefront, Keyboard shortcuts, Contact support, Sign out) opens from the person's name at the bottom. A phone splits it up, see below.
- The header has search, notifications and New order on every page. When it is short of room, as on a tablet with the menu open, the search is only its icon, and a product leaves out notifications (#1228). Orders needing attention are on the dashboard; the header has them only for people who cannot open it.

## Phone (under 640 px)

| On a computer | On a phone |
|---|---|
| Left menu | Five bottom tabs: **Today, Orders, Packing, Pickup, Menu**. The Menu tab has the number of the inbox, which is inside it (#1203). Orders is a tab, so Menu leaves it out with its sub-items; Waiting list is there as an item of its own with its number (#1211) |
| Table with columns | Two-line rows: name first, then what and how; state and money at the right |
| Side preview | A tap opens the full page |
| View tabs | The same views as buttons to swipe sideways |
| Filters in a row | One filter button, opens from the bottom |
| Main button in the header | Full width at the bottom, always visible, 48 px |
| Dialog | Panel from the bottom |
| Bulk change | Not on the phone |

While Menu is open:

- The header has "Menu", search and notifications, and nothing of the page behind it.
- The person's name opens My profile, and Sign out is a button beside it. Three dots between them open the rest of the account menu, which the picture leaves out.
- An arrow to the right means the module only opens its page. A module with sub-items keeps the arrow down, because a tap on it is the only way to them.

Everything to tap is at least 44 px. Text is 15 px, and 16 px in fields. Tablets keep the computer layout with the menu collapsed; the title and the buttons of the header also fit when it is open.

## Accessibility

- Every control has a label and works with the keyboard; focus is visible and returns to where it was after a dialog.
- Toasts and saved states are announced (`role="status"`); blocking errors use `role="alert"`.
- Text contrast is at least 4.5 : 1.
- Works at 200 % zoom.
