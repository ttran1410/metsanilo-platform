---
status: current
area: testing
code:
  - vitest.config.ts
  - tests
  - src/app/api/admin/module.ts
  - .agents/skills/playwright-cli
last_verified: 2026-12-30
---

# Test guide

Start here to test Metsänilo by hand or with automation, in the browser or through the API, and to write or update a test plan.

| I need to | Read |
|---|---|
| Test one module | [Functional tests](functional.md) |
| Test that one module's change reaches another | [Integration tests](integration.md) |
| Test a whole business flow | [End-to-end flows](e2e-flows.md) |
| Look up a case ID, record a run, see known issues | [Manual test plan](../engineering/e2e-manual-test-plan.md) |
| Create users and data | [Test data](../engineering/e2e-test-data.md) |
| Agree on a word, a status or an error code | [Glossary](../product/glossary.md) |
| Run the automated suite | [Testing](../engineering/testing.md) |
| Check a business rule | [Product docs](../product/overview.md) |

## The three levels

| Level | Question it answers | Scope | IDs | Automate with |
|---|---|---|---|---|
| Functional | Does this module follow its own rules? | One module, one action, one rule | `SF`, `OI`, `OL`, `SE`, … in the [manual plan](../engineering/e2e-manual-test-plan.md) | Vitest domain or route test |
| Integration | Does a change in A have the right effect in B? | Two or more modules, one action | `INT-nn` | Vitest route test that reads both sides |
| End-to-end | Can a person finish the job? | Several roles, many steps | `E2E-nn` | API script today; browser script with `playwright-cli` |

Put a check at the lowest level that can prove it. A price limit is functional. "Cancelling gives the litres back" is integration. "A customer orders and collects berries" is end-to-end.

## Module map

```text
                 Settings ──► (cutoff, open/closed shop, pages, payment methods, locations, channels)
                                     │
Catalog ──► Seasons ──► Availability ──► Storefront ──► Order intake ──► Orders ──► Payments
 product     harvest      litres per day     dates          │              │           │
 package     dates                                          ▼              ▼           ▼
                                                        Customers      Notifications  Reports
                                                            │                        Dashboard
                                         Reviews ◄──────────┘
        Users and permissions guard every admin action · Audit records every change
```

## Test in the browser

1. Start a throwaway database and app: [Test data](../engineering/e2e-test-data.md#start-each-run-on-its-own-database).
2. Sign in at `/admin/login`, one separate browser session per role.
3. Do the steps. Check the screen first.
4. Check what the screen does not show: the audit entry, the litres on the day, the order version. Use the API or the database.
5. Record the result in the [run log](../engineering/e2e-manual-test-plan.md#run-log).

Two things look like bugs but are not:

- A page first shows a loading state. Wait for the data before you judge it.
- Hidden is the rule for an action a user may not do. A form they may only read stays visible with a notice. See the [display rule](../product/access-control.md#admin-ui-permission-display-rule).

## Test through the API

| Rule | Detail |
|---|---|
| Sign in | `POST /api/auth/better/sign-in/email` with `email` and `password`. Keep the cookie |
| `Origin` header | Must equal `BETTER_AUTH_URL` on sign-in. Send it on every request |
| Success | `{ "data": …, "correlationId": "…" }` |
| Failure | `{ "code", "message", "detail", "fieldErrors", "correlationId" }`. Check the status **and** the `code` |
| Changing something | Read the record, then send its `version` as `expectedVersion`, or for a review its `updatedAt` as `expectedUpdatedAt`. An old one gives `409 STALE_VERSION` |
| Creating an order | Send a new UUID as `idempotencyKey`. The same key and data return the first receipt |
| Order of checks | Session (`401`) → permission (`403`) → input (`422`) → record and rules (`404`, `409`) |

That order matters: test a missing permission with any body, but test input rules with a role that has the permission.

Expected results for every admin route:

| Test | Expected |
|---|---|
| No cookie | `401 UNAUTHORIZED` |
| Signed in, no permission | `403 FORBIDDEN`, nothing changed |
| Temporary password not changed | `403 FORBIDDEN`, `detail.reason` `PASSWORD_CHANGE_REQUIRED` |
| Wrong or missing field | `422 VALIDATION_ERROR` |
| Old `expectedVersion` | `409 STALE_VERSION`, nothing changed |
| Unknown ID, or another shop's | `404 NOT_FOUND` |

## Automate a test

**API and rules: Vitest.** Tests call the route handler directly, each on its own throwaway database. Copy the closest file:

| To test | Start from |
|---|---|
| Public orders | `tests/order-api.test.ts` |
| Order rules in a transaction | `tests/order-intake.test.ts` |
| Permission and input of an admin route | `tests/admin-route-permission-contract.test.ts`, `tests/admin-season-routes.test.ts` |
| Harvest and capacity together | `tests/season-sale-dates.test.ts`, `tests/shared-seasons.test.ts` |
| A screen or dialog | `tests/order-detail-permissions.test.tsx` |

Sign in with `authenticatedTestRequest` from `tests/auth-fixture.ts`. To prove a regression test, run it on the code from before the fix; it must fail there.

**Browser: `playwright-cli`.** The repository has no committed browser suite. Script flows with `playwright-cli` ([skill](../../.agents/skills/playwright-cli/SKILL.md)). Adding a permanent browser suite needs the owner's decision, because it adds a dependency and a CI job.

For stable browser steps:

- Find elements by role and visible name, for example button "Confirm". Do not use CSS classes.
- Match the start of a name. Many order buttons end with an emoji.
- Wait for a text that proves the result, for example "Order updated: CONFIRMED". Do not wait a fixed time.
- Create the data through the API and use the browser only for the step under test.

**What to automate first:** money, litres, permissions and version conflicts. Keep layout, wording and translations manual.

## Create or update a plan

### Any plan

1. Name the change: the issue, or the files in the diff.
2. Find the docs: `grep -rl "src/domain/orders.ts" docs`.
3. Pick the levels from the table below.
4. Choose cases with the technique list. Give each one an ID.
5. List the users and data each case needs. Reuse the [standard set](../engineering/e2e-test-data.md#standard-data-set).
6. Decide manual or automated for each case.
7. Write down what you leave out and why.

| What changed | Functional | Integration | End-to-end |
|---|---|---|---|
| Text or style | The screen, fi and en | — | — |
| Input rule | Both sides of the limit, UI and API | — | — |
| Permission | The route with and without it, the button | Every screen that links to it | The flow of the role that lost or gained it |
| Order status, price or payment | The rule and each refusal | Litres, reports, dashboard, audit | E2E-01, E2E-02 |
| Capacity, season or harvest | The rule and each refusal | Storefront dates, open orders, sale dates | E2E-03, E2E-05 |
| Setting | Save, invalid value, old value | Every place that reads it | E2E-08 |
| Database schema | The changed module | Every module that reads the table | All, on a migrated copy |

### How to choose cases

| Technique | Use it for | Example |
|---|---|---|
| Limits | Numbers, lengths, dates | Quantity 0, 1, 100, 101 |
| Groups | Formats and types | Phone `040…`, `40…`, `+358…`, `+358 (0)40…`, `00358…`, `358…`, and `12` |
| State table | Statuses | Every status × every next status |
| Decision table | Rules with several inputs | Harvest status × season status × switch |
| Role matrix | Permissions | Each route × each user |
| Same moment | Versions, last litres | Two people save the same order |
| Repeat | Retries | The same order sent twice |

### Functional plan

1. Copy the module's section from [functional.md](functional.md).
2. Keep the rules your change can affect. Add the new rule.
3. For each rule write one case that works and one per refusal.
4. New rule: add a row there and a case to the manual plan. Changed rule: edit both.

### Integration plan

1. Find the module in [integration.md](integration.md), as source **and** as target.
2. For each link, do the action and read the other module.
3. Test the refusal too: a refused action must leave the other module unchanged.
4. New link: add an `INT` row.

### End-to-end plan

1. Pick the flows from [e2e-flows.md](e2e-flows.md) that pass through the change.
2. Change only the steps that differ. Do not copy a flow for one variation; add a row under **Variations**.
3. A new flow needs a goal, roles, data, steps in the UI and API, and a result you can check.

### Case template

```markdown
| ID | Role | Data | Steps | Expected | UI / API | Automated by |
|---|---|---|---|---|---|---|
| OL-23 | Staff | READY pickup order, unpaid | Hand over, pay later | PICKED_UP; litres stay reserved; audit `order.status_changed` | Both | tests/order-api.test.ts |
```

## When is testing done?

- Every changed rule has a passing case and a refusal case.
- Every affected `INT` link and `E2E` flow has a result.
- Failures are sorted into data, plan or product, as in [triage](../engineering/e2e-test-data.md#triaging-a-failure-and-filing-an-issue).
- Before filing a bug, search the open ones: `gh issue list --label bug --search "orders in:title"`.
- What was not tested is written down.
