---
status: current
area: engineering
code:
  - ops/turso-token-rotation.json
  - .github/workflows/turso-token-rotation-reminder.yml
  - scripts/customer-retention.ts
last_verified: 2026-12-19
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
