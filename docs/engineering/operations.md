---
status: current
area: engineering
code:
  - ops/turso-token-rotation.json
  - .github/workflows/turso-token-rotation-reminder.yml
  - scripts/customer-retention.ts
  - src/domain/data-cleanup.ts
  - scripts/season-mapping.ts
  - src/domain/season-mapping.ts
  - scripts/season-cutover.ts
  - src/domain/season-cutover.ts
last_verified: 2026-12-28
---

# Production operations

Recurring production work other than releases. Every production change here needs the owner's approval for the exact operation ([decision 0002](../decisions/0002-manual-production-approval-and-ephemeral-credentials.md)). Incident handling is in [SECURITY.md](../../SECURITY.md#incident-minimum).

## Backups

| Backup | When | Keep |
|---|---|---|
| Turso copy `mbkp-YYYYMMDD-HHMM-<sha7>` | Before every migration, destructive backfill, retention apply, or bulk operation | 14 days after the change is verified |
| Encrypted export (`turso db export`) | Not automated yet | Proposed: weekly in season, monthly off season |

```bash
turso db create "mbkp-$(date -u +%Y%m%d-%H%M)-<sha7>" --from-db metsanilo-production --wait
turso db list                      # find old copies
turso db destroy <expired-copy>    # owner only, after checking the name twice
```

Backups contain customer PII and credentials. Never store exports in the repository, CI artifacts, or unencrypted cloud storage.

To check a backup or restore candidate, open the copy, run `npm run db:status` against it (it must be current for the commit it was taken at), and compare row counts of `orders`, `customers`, and `users` with production. A restore means: create a new database from the copy, point Vercel's `TURSO_DATABASE_URL` at it, deploy, and keep the old database for investigation. Writes made after the copy are lost, so restoring is an owner decision.

Open questions (recovery targets, point-in-time recovery on the Turso plan, legal retention) are in [open questions](../roadmap/open-questions.md).

## Turso token rotation

The production `TURSO_AUTH_TOKEN` expires on the date in `ops/turso-token-rotation.json`. The weekly GitHub workflow `turso-token-rotation-reminder.yml` opens an issue 14 days before expiry and when production health fails. It never touches tokens.

1. Create a token scoped to `metsanilo-production` with the approved expiry: `turso db tokens create metsanilo-production --expiration <duration>`. Keep it in the terminal only.
2. Replace `TURSO_AUTH_TOKEN` in the Vercel Production environment (`vercel env rm TURSO_AUTH_TOKEN production`, then `vercel env add TURSO_AUTH_TOKEN production`).
3. Release the current `main` with the [release runbook](release.md) (no migration expected) and confirm health and admin sign-in.
4. Update `ops/turso-token-rotation.json` with the new creation and expiry dates in a PR.

Keep the old token valid until step 3 passes. Do not run `turso db tokens invalidate` as cleanup: it invalidates every token for the database, including the live one.

The reminder's optional Vercel check needs the GitHub secrets `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, and `VERCEL_TEAM_ID`; without them it still checks expiry and health.

## Customer retention

`scripts/customer-retention.ts` lists (`--dry-run`) or anonymizes (`--apply`) customers eligible under the customer retention decision (see the [decisions index](../decisions/README.md)). It is not scheduled. Against production, only with owner approval and after a backup, from the same clean shell as [release step 3](release.md#3-load-production-database-settings-safely):

```bash
NODE_ENV=production node --env-file=.env.production.local node_modules/tsx/dist/cli.mjs scripts/customer-retention.ts --dry-run
```

The report starts with `target`, the database host. Check it in the dry run before you apply. A remote database is refused outside production mode (`NODE_ENV=production` or `RELEASE_PREFLIGHT=true`) before the script connects (#792). Each `--apply` handles one batch (`--batch-limit`, default 100), and the next run continues with the next customers, so repeat it until `eligibleCount` is 0.

Both modes also show `oldData`: how much the [cleanup of old data](../product/customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194) would delete (#1194). `--apply` deletes it first, all at once whatever the batch limit is, and then prints `deletedOldData`.

It validates the full runtime environment, so `.env.production.local` must also hold `BETTER_AUTH_SECRET` (pulled empty as a sensitive variable; export it in the shell for the run).

## Mapping harvest seasons to shared seasons

`scripts/season-mapping.ts` puts existing harvest seasons into shared seasons (#480). Preview only reads. Apply writes, so against production it needs owner approval for that run and a backup first. Orders, reservations and capacity never change. Keep plan files outside the repository.

1. Write a suggested plan. The report lists unmapped and overlapping harvest seasons, open orders, future capacity, existing shared seasons, and window counts before and after.

   ```bash
   npm run season-mapping -- --preview --write-plan=/path/plan.json
   ```

2. Edit the plan. Suggestions come from dates and products only, so check every group. Move harvest seasons between groups or list their IDs in `leftOut`, name each new season in Finnish and English, widen its dates if harvests may be extended later, check its status, and set `confirmed: true` on each group you accept.
3. Recheck the edited plan until `stale` is empty and every group you want is `READY`. A `BLOCKED` group lists each conflict; correct the harvest dates in Products, or change the group. Leaving out one of two overlapping harvest seasons does not unblock the other. Archived ones cannot be edited: change the other's dates, or delete the archived one if no order or capacity uses it.

   ```bash
   npm run season-mapping -- --preview --plan=/path/plan.json
   ```

4. Apply as yourself. Each group commits alone, with at most 25 harvest seasons; blocked and unconfirmed groups are skipped.

   ```bash
   npm run season-mapping -- --apply --plan=/path/plan.json --actor=<your staff email>
   ```

5. Compare `before` and `after` in the report. `invariants` holds order, money and capacity totals; they differ only if customers or staff changed orders or capacity during the run. Preview again: `unmapped` must be 0, or only what you left out, before the cutover.

`STALE_VERSION` means a harvest season or shared season changed, or a harvest season was created, after the preview. Nothing in that group or later ones is written. For a mapping plan, start again from step 1; for an undo plan, see below. If a run stops partway, run the same plan again: applied groups are recognized and skipped. Exit code 1 means a group was blocked or the run stopped.

To reverse a run, set `confirmed: true` in the `plan.json.undo-<time>.json` file that apply wrote before its first change, then preview and apply that file. Groups that were never applied are skipped. One harvest season edited since makes the whole file `STALE_VERSION`: check that edit, then set its version to the `currentVersion` that preview lists under `stale`, or remove it from the file. Undo is blocked for archived shared seasons and once `SHARED_SEASONS_ENFORCED` is on. It leaves the created shared seasons empty; delete them on the Seasons page. Each change is also in the audit log as `harvest_season.mapped` or `harvest_season.unmapped`, with the shared season before and after.

For production, use the clean shell from [release step 3](release.md#3-load-production-database-settings-safely), export `BETTER_AUTH_SECRET` as for customer retention, and confirm that `target` in the report is the production host:

```bash
RELEASE_PREFLIGHT=true node --env-file=.env.production.local node_modules/tsx/dist/cli.mjs scripts/season-mapping.ts --preview --write-plan=/path/plan.json
```

## Season cutover

Turns on `SHARED_SEASONS_ENFORCED` (#489). From then on a product sells only from the days of its own active harvest season. An "old day" below is a daily row without a harvest season.

**Each step marked "approval" is a separate production operation and needs the owner's approval for that step.** Pick a quiet hour and ask staff not to change harvests, seasons or capacity, and not to take phone orders for days without capacity, from step 3 to step 7. Customers can keep ordering. A day opened meanwhile fails the check again.

For production, use the clean shell from [release step 3](release.md#3-load-production-database-settings-safely) in a clean checkout of the live commit. Vercel pulls sensitive variables empty, so export them for this shell too. Check that `target` in each report is the production host:

```bash
export BETTER_AUTH_SECRET=...            # the production value; do not save it
export SHARED_SEASONS_ENFORCED=false     # the check does not depend on it, but an empty value is refused
RELEASE_SHA=$(git rev-parse HEAD)
test -z "$(git status --porcelain)" && echo "clean" || echo "STOP: uncommitted files would be uploaded"
cutover() { RELEASE_PREFLIGHT=true node --env-file=.env.production.local node_modules/tsx/dist/cli.mjs scripts/season-cutover.ts "$@"; }
```

1. **Release the current code with the switch off** (approval). Follow [the release runbook](release.md). Old deployments must not take orders: the check fails unless the live site serves this checkout's commit.
2. **Map every harvest season** (approval), as [above](#mapping-harvest-seasons-to-shared-seasons).
3. **Check, and save the report.** It only reads, and exits 1 while anything blocks. Keep it outside the repository.

   ```bash
   cutover --check --live-url=https://metsanilo.vercel.app > /path/before.json
   ```

4. **Back up, then close the old days** (approval). Closing takes them off sale at once, before the switch. Reservations stay.

   ```bash
   turso db create "cutover-$(date -u +%Y%m%d-%H%M)" --from-db metsanilo-production --wait
   cutover --close-legacy-days --preview
   cutover --close-legacy-days --apply --actor=<your staff email>
   ```

   If it stops partway, run it again: closed days are skipped.
5. **Resolve the remaining blockers and check again** until `ready` is `true`. Compare `totals` and `days` with step 3: closing changes no litres or money, so only new or cancelled orders and your own capacity edits may differ.
6. **Turn the switch on** (approval). Run `vercel env add SHARED_SEASONS_ENFORCED production` with the value `true`, then release steps [6](release.md#6-deploy-without-moving-the-domain) and [7](release.md#7-assign-the-canonical-alias-and-prove-it-moved). First note the URL of the deployment that is live now (`vercel inspect https://metsanilo.vercel.app`): it has the switch off and is the one to switch back to. A deployment keeps the value it was built with.
7. **Check again and look at the shop.** Run step 3 once more. Both deployments have the same commit, so `ALIAS OK` does not prove the switch changed: `vercel inspect https://metsanilo.vercel.app` must show the new deployment. `/fi` and `/en` list only harvest dates, and the Seasons page no longer warns that seasons do not control sales yet.

| Blocker | Resolve it |
|---|---|
| `INCOMPATIBLE_CLIENT` | Release this checkout first (step 1) |
| `HARVEST_WITHOUT_SEASON` | Map it (step 2), or complete or archive it. Fix an overlap first: an archived harvest cannot be edited |
| `OVERLAPPING_HARVESTS` | Change the dates of the harvest that can still be edited. Two finished harvests do not block |
| `OPEN_LEGACY_DAY` | Close the old days (step 4) |
| `UNPLANNED_HARVEST_DAY` | Old orders hold litres on a harvest date without harvest capacity, where a phone order that overrides the closed day would sell its litres on top of them. Plan the harvest day with at most `unsoldMl`, or mark it sold out |
| `DOUBLE_SALE` | The harvest offers litres that old orders already hold. Lower the harvest day's capacity by `excessMl`, or mark it sold out. If there really are more berries, raise the old day's capacity |
| `UNFINISHED_ORDERS` | Orders on this date, past dates included, are not finished although their harvest or its season is completed or archived. They could no longer move to another day. Fulfil or cancel them. A completed harvest or season can be reopened instead; an archived one cannot |
| `BALANCE_MISMATCH` | Reserved litres differ from the orders. Stop and find the cause; never edit the numbers to pass the check. Known cause: deleting an order after handover keeps its litres reserved, so its day blocks until the date has passed |

Warnings do not block. `DAY_WITHOUT_HARVEST`: customers cannot order that day after the cutover; plan a harvest if they should. `HARVEST_NOT_SELLING`: the harvest or its season is not active. `HIDDEN_HARVEST_DAY`: the product's sale dates closed days of this harvest, and nothing reopens them once the switch is on; reopen them in Availability after step 7. `ORDERS_WITHOUT_SEASON`: past orders keep no season until someone reviews them.

**Stop** if a step reports the wrong `target`, `BALANCE_MISMATCH` has no explanation, or `totals` changed for a reason you cannot name.

### Switch back

Needs approval. Return to the previous deployment, which has the same code with the switch off, and remove the variable so the next release does not turn it on again:

```bash
vercel rollback <deployment-from-step-6> --yes
vercel env rm SHARED_SEASONS_ENFORCED production
```

- Never return to a deployment older than step 1.
- Old days stay closed. Do not reopen them, and do not plan a date without a harvest: that would sell berries the harvest already offers.
- Confirm it: `vercel inspect https://metsanilo.vercel.app` shows the earlier deployment, and the Seasons page warns again that seasons do not control sales yet. A paused season or harvest still refuses new orders.
- The product's own sale dates control sales again and may be outdated, which hides valid harvest days. Compare them with the harvests on the Products page. Saving a harvest sets them from the product's current harvest, else its next active one, but is refused (`PRODUCT_WINDOW_CONFLICT`) while an unfinished order, or a day from today on with reserved litres, lies outside those dates. Until those orders are cancelled, or finished and past, the hidden days stay hidden. That loses sales but never sells a berry twice.
- Mappings, orders and audit entries stay. Run `--check` before trying again.
