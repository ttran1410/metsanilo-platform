---
status: current
area: access-control
code:
  - src/lib/permissions.ts
  - src/domain/access.ts
  - src/domain/admin-user-actions.ts
  - src/domain/user-target-rules.ts
  - src/domain/passwords.ts
  - src/domain/audit.ts
  - src/domain/audit-query.ts
  - src/domain/audit-actions.ts
  - src/lib/better-auth.ts
  - src/lib/session-timing.ts
  - src/lib/session-lifecycle
  - src/lib/csv-text-cell.ts
  - src/app/api/admin/module.ts
  - src/app/admin/portal-auth.ts
  - src/app/admin/session-guard.tsx
  - src/app/admin/sign-out-button.tsx
  - src/app/admin/login
  - src/app/admin/change-password
  - src/app/admin/profile
  - src/app/admin/users
  - src/app/admin/audit
  - src/proxy.ts
  - src/lib/safe-redirect.ts
last_verified: 2027-01-02
---

# Access control, authentication, and audit

Staff sign in with email and password (Better Auth). Each staff user belongs to the shop with one role; the role gives default permissions, and non-admin users can have per-user grants or revocations. Every admin API route checks permissions on the server; the admin UI hides what a user cannot use. Sensitive actions are written to an audit log that admins can search and export.

## Roles and defaults (`defaultPermissionsForRole`)

| Role | Default permissions |
| --- | --- |
| `ADMIN` | All 67 permissions; overrides are ignored and cannot be set or reset |
| `MANAGER` | All except `orders.delete` and `audit.export` |
| `STAFF` | `dashboard.read`, `notifications.read`, `reports.capacity.read`, `orders.read/create/update/transition`, `orders.payment.read/write`, `waiting_list.read/write`, `catalog.product.read`, `availability.read`, `availability.sold_out`, `customers.read/write`, `inbox.read/reply`, `reviews.read/create`, `media.read/write` |
| `CONTENT_CREATOR` | `media.read/write`, `reviews.read/create/moderate`, `catalog.product.read`, `catalog.product.copy`, `theme.manage` |

- Defaults are computed, not stored, so changing them reaches existing users immediately; their explicit overrides remain.
- STAFF do not get refunds (`orders.refund`), late refunds after the refund window (`orders.refund.override`), item pricing, linking orders to seasons (`orders.season_link`), capacity planning (`availability.write`), review moderation, or exports.
- One shop only (`SHOP_ID`); multi-shop is in the [backlog](../roadmap/backlog.md). Berry pickers are not users and never sign in ([pickers](pickers.md)).
- Admin and Manager can create, approve, and mark paid the records they created themselves. This is an accepted pilot choice: there is no separation of duties.

## Permission catalogue (`PERMISSIONS`, 67 entries)

| Group | Permissions |
| --- | --- |
| Orders and payments | `orders.read`, `.create`, `.update`, `.transition`, `.payment.read`, `.payment.write`, `.pricing`, `.refund`, `.refund.override`, `.export`, `.delete`, `.archive`, `.override_closed_date`, `.season_link`, `waiting_list.read`, `.write` ([waiting list](waiting-list.md)). A [test order](orders.md#test-orders) needs the role Admin, not a permission |
| Availability | `availability.read`, `.write`, `.sold_out`, `.cutoff.override`, `delivery.override` |
| Customers | `customers.read`, `.write`, `.identity.resolve`, `.anonymize`, `.retention.manage`, `.consent.write` |
| Inbox | `inbox.read`, `.reply`, `.manage` (block visitors, delete conversations, change the bot's answers) ([inbox](inbox.md)) |
| Pickers | `pickers.read`, `pickers.manage` (including obtaining or replacing a team member's private link), `picking.read` (see trips), `picking.write` (write an answer by phone, record litres), `picking.pay` (see what the shop owes, pay, cancel a record, download the list for the accountant, delete old purchases) ([pickers](pickers.md#litres-and-payments-1191)) |
| Products and photos | `catalog.product.read`, `.copy`, `.write`, `.delete`, `catalog.package.write`, `media.read`, `media.write` |
| Reviews and storefront | `reviews.read`, `.create`, `.moderate`, `.feature`, `.visibility`, `theme.manage` |
| Dashboard and reports | `dashboard.read`, `notifications.read`, `reports.sales.read`, `.capacity.read`, `.payments.read`, `.customers.read` |
| Settings, users, audit | `shop_users.read`, `.manage`, `.password_reset`, `shop_permissions.read`, `.assign`, `settings.read`, `.operational`, `.sources.read`, `.sources.manage`, `.fulfillment.read`, `.fulfillment.manage`, `audit.read`, `audit.export` |

- Every entry in `PERMISSIONS` is checked by some code. Names nothing checks yet live in `COMING_SOON_PERMISSIONS` (20 placeholders, such as `invoices.read`) and are not shown in the editor.
- `HIGH_RISK_PERMISSIONS` marks 16 permissions for warning in the UI.
- `PERMISSION_LABELS` and `PERMISSION_GROUP` are typed over every permission, so any permission the server accepts can be shown and granted.
- Legacy alias `catalog.product.delete_unreferenced` → `catalog.product.delete`.

## Overrides (`resolveUserPermissions`)

- Effective = role defaults ∪ grants − revocations; revocations win, including over legacy aliases.
- Permission edits store only deviations from the role; restoring a default removes its override row.
- Creation and reset store no inherited rows.
- Role change keeps deliberate overrides and removes inherited rows only when a creation/reset audit proves the same timestamp, role default, and value (an explicit permission audit takes precedence).
- Rows without conclusive provenance block a role change with `409 PERMISSION_REVIEW_REQUIRED` (`detail`: `fromRole` and rows `id`, `permission`, `granted`, `updatedAt`). Only ADMIN may retry with that exact `permissionReview` snapshot; a changed snapshot needs fresh review. The role change, confirmed snapshot, removed rows, and session revocation commit together.

## Saving a role and permissions together

`PUT /api/admin/users/[id]/access` (#958) is the only way to change single permissions (#963). It takes the role, every permission the person should have, and `expected`: the role and permissions the page was loaded with.

- Everything is saved in one transaction or not at all. Only differences from the new role are stored, and the person is signed out once. Saving what is already stored changes nothing and signs nobody out.
- `409 STALE_VERSION` when the stored role or permissions are not the expected ones.
- It needs `shop_permissions.assign`, and `shop_users.manage` too when the role changes. The rank rules below apply, and an ADMIN's permissions cannot be fewer than all.
- A role change follows the review rule above (`409 PERMISSION_REVIEW_REQUIRED`).
- Each changed difference has its own `user.permission_granted` or `user.permission_revoked` entry, beside `user.role_updated`.

## User management rules

- Only ADMIN may create or promote a user to `ADMIN` or `MANAGER`. `shop_users.manage` lets others assign `STAFF` and `CONTENT_CREATOR` only.
- Only ADMIN may change an ADMIN or a MANAGER: name, role, permissions, status, password, and sign-ins (USR-12, #1488). Everybody may change their own name.
- Nobody gives a permission that they do not have (USR-11, #1488). It holds for a single permission, a role, a new account, and going back to the role's permissions: `403 FORBIDDEN`, which names the missing permissions. What the person has already may stay, and anything may be taken away. So a STAFF member with `shop_users.manage` cannot make a CONTENT_CREATOR, who may moderate reviews.
- Nobody gives a new password to a person who has a permission that they do not have (USR-13, #1492): `403 FORBIDDEN`, and the old password still works. They would know the password and could sign in with those rights. Activating such a person again stays possible.
- Nobody changes their own role, suspends themselves, or resets their own password here; editing your own display name is allowed.
- `userTargetActions` (`src/domain/user-target-rules.ts`) tells the UI which actions to hide; `src/domain/admin-user-actions.ts` enforces the same rules.
- Seeing somebody's permissions needs `shop_permissions.read` (included in `shop_permissions.assign`).
- The server makes a new user's first password with `randomPassword()`, as a password reset does (#965). `POST /api/admin/users` returns `{ user, temporaryPassword, temporaryPasswordExpiresAt }` and ignores a `password` that is sent. The screen shows it once; it works for 24 hours and must be changed at the first sign-in. It is never logged or audited. If it is lost, reset the password.
- An email that somebody has already is `409 CONFLICT`. Its `detail` has the `displayName` of that person when they belong to this shop, and nothing for anybody else.
- User creation, role changes, and permission grants/revocations are audited (`user.created`, `user.role_updated`, `user.permission_granted`, `user.permission_revoked`).
- Users directory: server pagination; URL owns `q`, `role`, `page`, `pageSize` (the API's default is 20, the screen asks for 25; legacy `limit` → `pageSize`); filter or size change resets the page. The API clamps the page to the filtered range and orders equal display names by user ID. `counts` (`all`, `active`, `suspended`) covers the whole shop, whatever is filtered.
- A suspended person who signs in with the right password gets `401 ACCOUNT_SUSPENDED` and is told to ask an admin. With a wrong password the answer is the same as for an unknown email, so nobody can test who works here.
- A first or reset password that is older than 24 hours gets `401 TEMPORARY_PASSWORD_EXPIRED`, also only when it is the right one (#962). A state of the temporary password that makes no sense is refused without a reason.
- `lastSeenAt` on each user is when the person last used the admin. Signing in writes it (`src/lib/better-auth.ts`), then the activity call of an open admin page at most every five minutes (`LAST_SEEN_THROTTLE_MS`), and it stays after sign-out. It is null until their first sign-in or activity after migration 0059.

## Users screen (`/admin/users`, #958)

A list beside one person's panel. The address holds the view (All, Active, Suspended), `q`, `role`, the page and the open person (`open`), who can be on another page of the list.

- Last seen says "Now" under ten minutes, "Today", or the day. Without a time it says "Never" while the first password is unused, and otherwise "Not known".
- The panel shows the role and every permission by group. A permission that differs from the role is named in blue, and "Same as Staff" removes the differences. One button saves role and permissions together. Chosen differences stay while another role is tried. A permission that the actor does not have cannot be ticked, and a role that would give one is not offered.
- After `STALE_VERSION` the panel loads the other person's changes and keeps the chosen ones on top. Leaving with unsaved changes asks first, and can save them.
- The first password closes only with its close button or "I have saved it", because it cannot be shown again.
- `PERMISSION_REVIEW_REQUIRED` opens the list of older differences. An admin can save anyway; others are told to ask one.
- The panel and the row menu have New first password, Change the name, Sign out everywhere, and Suspend or Activate. A refused step explains itself in the panel. When the person may do more than the actor, New first password is missing and the panel says to ask an admin.
- Nobody sees another person's single sessions, here or in the API (#963); "Sign out everywhere" ends them all (`PATCH /api/admin/users/{id}` with `revoke_sessions`). "What was changed" opens the audit log for that person, with `audit.read`.
- Without `shop_users.manage`, `shop_permissions.assign` or `shop_users.password_reset` the screen is read-only and says so.

## Admin UI permission display rule

- Server authorization is authoritative; hiding a nav item or button is not authorization. `src/proxy.ts` only rejects obvious unauthenticated traffic.
- Hide actions the user cannot use — do not render them disabled or explain them only in a tooltip.
- Keep forms visible but read-only with one note naming the missing permission (`permissionLabel`).
- When a step depends on someone else's permission, show a short explanation instead of the button (e.g. pending delivery fee).
- Hide a section or toolbar that becomes empty.
- Links to other admin pages show only when the user can open them (`adminModuleAccess`, `canOpenAdminHref` in `src/app/admin/portal-auth.ts`). Reports opens with any one report permission.
- `/admin` sends a user without `dashboard.read` to the first navigation item they can open (`firstPermittedAdminHref` over `adminNavigation`), for example Products for a default Content creator; the "no access" message shows only when no item is enabled (#531).
- New order and past order (`orders.create`) keep users without `orders.read` on an empty form after saving. Without anything on sale New order says so, and links to Products only with `catalog.product.read`.
- Self-service routes (`GET/PATCH /api/admin/profile`) use `authenticatedOnly: true`: active session in this shop, no permission.

## Authentication and sessions

- Better Auth is the only provider (`src/lib/better-auth.ts`, mounted at `/api/auth/better`). Sign-up is disabled; staff accounts are created by admins.
- The `users` table owns shop membership, role, and active flag; Better Auth tables own credentials and sessions.
- A session is refused if the user is inactive, in another shop, or has an expired temporary password.
- Absolute session lifetime 8 hours (no rolling refresh); idle timeout 60 minutes (`src/lib/session-timing.ts`).
- `mustChangePassword` users are redirected to `/admin/change-password` and blocked from operational actions. That page alone calls `adminContext({ firstPassword: true })`; somebody signed out is sent from it to sign in.
- Sign-in returns to the requested admin page (path and query) whether the browser had no session cookie (the proxy builds `next`) or an expired one (`adminContext` reads the proxy's `x-admin-requested-path` header). `next` always passes `getSafeAdminRedirect` (`src/lib/safe-redirect.ts`): only same-origin `/admin` paths other than login and change-password; anything else returns to `/admin`. The forced password change keeps the same `next`.
- Password rule: ≥ 8 chars with upper, lower, digit, and special character (`src/domain/passwords.ts`). Hashing is scrypt. A wrong current password is `401` with `fieldErrors.currentPassword`; an ended session is `401` without it. The current password as the new one is `422` with `fieldErrors.newPassword`, so the first change cannot keep the password that an admin knows. A body that is not JSON is `422 VALIDATION_ERROR` (#751). Changing the password ends every session.
- A wrong password gets the same `401 INVALID_EMAIL_OR_PASSWORD` for a known and an unknown email, also when it breaks the password rule (#1107). The rule applies only where a password is set.
- A person ends their own sessions with `DELETE /api/auth/session`: `scope` `current`, `others`, or `single` with a `sessionId` (#962). A session of somebody else, or one that has ended, is `404 NOT_FOUND` and leaves no audit entry. It needs the same origin, and works before a first password is changed.
- Role changes revoke the user's sessions. MFA, email verification, and self-service password recovery are not built.

### Sign-in, password and profile screens (#962)

- **Sign in** gives one message for a wrong email and a wrong password, and empties only the password. A suspended account, a first password that is too old, too many tries and no answer each have their own message that says what to do. The form is a `post`, so one sent before the page is ready does not put the password in the address.
- **Change password** has one field for the new password, with an eye button and a tick for each rule. With a first password it is a page without the menu; later it belongs to My profile. Afterwards the sign-in page opens with the email filled in. The email stays in the tab's memory and is never in the address.
- When the answer to a password change was lost, the page says that trying again is safe. If the session has ended by then, it says to try the new password first.
- **My profile** shows email and role as text. Under "Where you are signed in" a person signs out one other device, or all others when there are several. This device is ended with Sign out.
- **Sign out** in the account menu, the phone menu and My profile opens the sign-in page only after the server said yes, or when the session had already ended. After a lost connection or a server error the page stays and a dialog says that the person may still be signed in, with "Try again" (#1111). Signing out, the end of the session and the sign-in page also remove [unsent inbox replies](inbox.md#the-screen-admininbox-1203) from the tab (#1203).
- **Before the end** a question appears for the last five minutes. "Stay signed in" asks for more time; while the question is open, other activity does not. At the 8-hour limit nothing gives more time, so it only offers to finish the work, once.
- **Sign out in that question** opens the sign-in page and tells the other tabs only after the server said yes, or when the session had already ended. After a lost connection or a server error the page stays and says "You may still be signed in", with "Try again". When the time runs out meanwhile, the message about the end takes its place (#1121).
- A `401` means that there is no session. When the session could not be read, the answer is `500 INTERNAL_ERROR`, so an open page does not say that somebody was signed out (#1121).
- **After the end** the page stays, blurred because it can show customers, under a message with the reason. It cannot be closed. "Sign in again" returns to the same page. When somebody chose Sign out in that question, every open tab goes to the sign-in page at once. After Sign out in a menu or My profile only that tab does; the others show the message when they are used again.

## Audit log (`/admin/audit`)

The screen (#959) is a list beside one event. The address holds the view (Everything, Money, Permissions, Personal data), `q`, the period (`dateRange`, last 7 days when absent), the person (`actor`), the area (`category`), the page and the open event (`open`).

- A row says when, who, what, which record and the first change, such as "40 € to 35 €". Times are the shop's, whatever the device's time zone is, and an open event shows them to the second (#935). The date in the name of an exported file is the shop's too.
- An event opened by a link shows even when the page, view or period leaves it out. "Copy support ID" copies the event's own ID, and the search finds it.
- Field names, amounts, litres, dates and statuses are written in words (`audit-words.ts`). "Everything stored" shows the entry as it was saved.
- A cleanup of old data (`data.cleaned_up`, #1194) is by System, such as "37 request counts". The event says what started it, and its record, "Storage times", opens Settings, Customer data.
- When details are hidden from the reader, the row says "Hidden" and the event names the missing permission: `customers.read` for a customer, `orders.read` for an order, `pickers.read` for a picker, `waiting_list.read` for a place in line, `inbox.read` for a conversation, `picking.pay` for a purchase. The area Pickers holds the picker entries, the changes to picker prices and levels (#1188) and the trips (`picking_trip.*`, #1189, details for `pickers.read`) and the purchases (`berry_purchase.*`, #1191), the area Orders the places in line, the area Customers the conversations (`message.sent`, `conversation.*`, `contact.blocked`, `.unblocked`, with IDs only; `conversation.deleted` also keeps the reason), and Personal data shows all of them too.
- When nothing is found, the page offers a longer period: 30 days, then all time.
- Export downloads a CSV of everything that matches, and only people with `audit.export` see it. The file also has a severity; the list does not (#963). The JSON export is in the API only.

- An entry names people by ID only, because entries are never deleted (#742, #914). The actor is the signed-in user's ID, or `system` or `public`. The details hold references and the names of changed fields, never a customer's, picker's, reviewer's or staff member's name or email, a review's text or reply, what was searched, or the secret of a private link. Reasons and notes that staff type are kept as typed.
- Entries written before that keep what they stored: an email as actor, `manager` (and `ADMIN`/`MANAGER` on archive and delete entries) from before #627 and #628, and names in some details. The list shows the current user for an ID or an email, without changing the entry.
- The severity in the exported file comes from `AUDIT_ACTION_SEVERITY` (`src/domain/audit.ts`) by exact action name; unlisted = `STANDARD`. `HIGH`: user creation/activation/suspension, role/permission/credential changes, irreversible deletions, anonymization, auth cutover, exports. `MEDIUM`: pricing, refund, delivery fee, order season link, archive, sold-out, merge, review rejection. New sensitive actions must be added to the registry.
- Titles come from one exact table, `AUDIT_ACTION_TITLES` (`src/domain/audit-actions.ts`, #959), which also covers names that only old rows have. An order's status change is called by its step ("Handed over"). A review's moderation that left its status as it was is called by what changed: "Featured the review", "Stopped featuring the review" or "Edited the review" (#963). An action without a title shows its code, and a test fails when the code writes one that is missing. New actions must be added to the table.
- `view` (`all`, `money`, `permissions`, `personal`) limits the list and the export to a fixed set of actions (`AUDIT_VIEW_ACTIONS`); an action can be in two views.
- `targetInfo` names the record (an order's number, "Blueberry, 28 Dec", "MobilePay") and has `href` only while the record exists. The page shows the link only to people who may open it. A deleted record keeps a name only when its entry stored one, except an order: all its entries show the number that its creation or deletion entry stored.
- `diff.changes` reads `before`/`after`, `xBefore`/`xAfter`, `xOld`/`xNew`, `fromX`/`toX`, plain `from`/`to` (field `value`), and two shapes of older edits: whole records in `from`/`to`, and `changedFields: { field: [old, new] }`. `diff.changedFields` lists fields whose values were not kept.
- `actors` is `{ value, label }[]`, each person once. `actor=<user ID>` also finds entries that name the person by their current email.
- Query (`GET /api/admin/audit`, `audit.read`; export `/api/admin/audit/export`, `audit.export`) parsed by `src/domain/audit-query.ts`: valid `category`, `dateRange`, `view`, `format` (`csv`/`json`), `page` 1–10000, `limit` 1–100; `q` (alias `search`). Invalid → `422`.
- List paginates in the database, newest first, ID tie-break; names loaded only for the returned page. The search matches the entry's own ID too, and finds an order by its number, a user by name or email and, with `customers.read`, a customer by name. Otherwise it is a case-insensitive substring of actor, action, entity, details with `%` and `_` literal (ASCII case folding).
- The list and both exports show an entry about a customer without the customer's name and details unless the reader has `customers.read`, and one about an order without its details unless they have `orders.read` (#1051). Who, what, when, the record's ID and the order number stay, and the summary names the missing permission. The search does not match hidden details.
- Export streams every match in batches of 500 by `(createdAt, id)` cursor; entries written during export are excluded; a later failure aborts the download rather than truncating. CSV cells use `csvTextCell` (quotes doubled; leading `=`, `+`, `-`, `@` prefixed with `'`).
