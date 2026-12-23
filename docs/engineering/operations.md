---
status: current
area: engineering
code:
  - ops/turso-token-rotation.json
  - .github/workflows/turso-token-rotation-reminder.yml
  - scripts/customer-retention.ts
  - scripts/season-mapping.ts
  - src/domain/season-mapping.ts
last_verified: 2026-12-23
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

To reverse a run, set `confirmed: true` in the `plan.json.undo-<time>.json` file that apply wrote before its first change, then preview and apply that file. Groups that were never applied are skipped. One harvest season edited since makes the whole file `STALE_VERSION`: check that edit, then set its version to the `currentVersion` that preview lists under `stale`, or remove it from the file. Undo is blocked for archived shared seasons and once `SHARED_SEASONS_ENFORCED` is on. It leaves the created shared seasons empty; delete them through the season API. Each change is also in the audit log as `harvest_season.mapped` or `harvest_season.unmapped`, with the shared season before and after.

For production, use the clean shell from [release step 3](release.md#3-load-production-database-settings-safely), export `BETTER_AUTH_SECRET` as for customer retention, and confirm that `target` in the report is the production host:

```bash
RELEASE_PREFLIGHT=true node --env-file=.env.production.local node_modules/tsx/dist/cli.mjs scripts/season-mapping.ts --preview --write-plan=/path/plan.json
```
