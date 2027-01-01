---
status: current
area: engineering
code:
  - package.json
  - scripts/migration-status.ts
  - scripts/migrate.ts
  - scripts/preflight.ts
  - src/lib/release.ts
  - src/app/api/health/route.ts
  - vercel.json
last_verified: 2027-01-01
---

# Release to production

Production is released by hand from the owner's machine with the Vercel and Turso CLIs ([decision 0002](../decisions/0002-manual-production-approval-and-ephemeral-credentials.md)). Nothing deploys automatically when `main` changes. This is the only release runbook; follow it top to bottom every time. The [test site](test-site.md) has its own guide.

| Fact | Value |
|---|---|
| Canonical URL | `https://metsanilo.vercel.app` |
| Vercel project | `metsanilo` (region `dub1`) |
| Turso database | `metsanilo-production` |
| Who may run it | The owner, or an agent the owner approved for this exact release |
| Release source | A clean checkout of `origin/main` with a green Verify run |

The two failures this runbook prevents:

- **The migration did not run, or ran against the wrong database.** Steps 3–5 print the target host and the applied/pending migrations before and after, and stop on any mismatch.
- **The alias still points at the old deployment.** Step 6 deploys without touching the domain, and step 7 promotes the exact deployment and proves the alias serves the release commit.

## One-time setup (owner)

Do these once; repeat only if the check fails.

1. **Stop pinning the release commit.** The Vercel Production environment contains a static `RELEASE_COMMIT_SHA` (`1fa1dbe`), so `/api/health` reports that commit whatever is deployed. Remove it; step 6 passes the real commit on every deploy:

   ```bash
   vercel env rm RELEASE_COMMIT_SHA production
   ```

2. **Confirm Git auto-deploy is off.** `vercel.json` sets `git.deploymentEnabled: false`. In the Vercel dashboard, Project → Settings → Git should show no production deployments from pushes.
3. **Remove tokens you do not need.** `.env.production.local` should not hold a `VERCEL_TOKEN`. If it does, delete the line and revoke the token in Vercel → Account Settings → Tokens unless the GitHub reminder workflow uses it (that one belongs in GitHub secrets only).
4. **Check that `main` is protected** so step 1 can trust CI: the ruleset `main: verify must pass` is active (Settings → Rules; see [Git flow](workflow.md#git-flow)). Also enable "Automatically delete head branches" (Settings → General).
5. **Attach the domain to the project.** In the Vercel dashboard, Project → Settings → Domains must list `metsanilo.vercel.app` for Production. Without it, `vercel promote` leaves the domain on the old deployment.

## Release steps

Run everything from the repository root in a **new terminal window**. Copy each block as is.

### 1. Prepare a clean release checkout

```bash
git fetch origin
git switch main && git pull --ff-only
test -z "$(git status --porcelain)" && echo "clean" || echo "STOP: uncommitted files would be uploaded"
RELEASE_SHA=$(git rev-parse HEAD); echo "$RELEASE_SHA"
gh run list --workflow verify.yml --branch main --limit 1
```

Stop unless the tree is clean, `HEAD` equals `origin/main`, and the latest Verify run for this commit is `success`. `vercel deploy` uploads the working directory, so uncommitted or untracked files end up in production.

### 2. See what is live and what changes

```bash
curl -fsS https://metsanilo.vercel.app/api/health; echo
LIVE_SHA=<commit from the health response>
git log --oneline "$LIVE_SHA..$RELEASE_SHA"
git diff --name-only "$LIVE_SHA..$RELEASE_SHA" -- drizzle src/db/schema.ts
```

If the health commit is `local`, unknown, or not an ancestor of `RELEASE_SHA`, the live state is untrusted: rely on step 3 for the database and treat this release as needing all migrations that `db:status` reports.

Read the commit list and every file in [docs/release-notes/](../release-notes/): they list what the owner must check or decide before this release (for example who needs explicit permission grants). Delete each note in a PR once it has been released. Any migration that is not backward compatible with the code that is live now must be split into expand and contract releases ([database migrations](database-migrations.md#backward-compatibility)).

### 3. Load production database settings safely

```bash
unset TURSO_DATABASE_URL TURSO_AUTH_TOKEN SHOP_ID RELEASE_PREFLIGHT NODE_ENV
vercel env pull .env.production.local --environment=production --yes
export TURSO_AUTH_TOKEN="$(turso db tokens create metsanilo-production --expiration 1d)"
```

- `node --env-file` never overrides a variable that is already set in the shell. A `TURSO_DATABASE_URL` left over from local work would silently redirect the migration, which is why the `unset` comes first.
- Vercel pulls sensitive variables empty, so the database token is created for this session and expires in a day. Do not print or save it.

### 4. Check the database before changing it

```bash
npm run db:status:production
```

The first line must read `Target: metsanilo-production-<org>.turso.io` (the hostname of the production database). Then:

| Output | Meaning | Action |
|---|---|---|
| `Database schema is current.` | No migration in this release | Go to step 6 |
| `N migration(s) pending.` with `PENDING` rows | Migrations to apply | Go to step 5 |
| `PROBLEM: … older than the newest applied migration` | A migration has an out-of-order timestamp; drizzle will skip it forever | Stop. Fix it in a PR (regenerate with a newer timestamp) |
| `PROBLEM: … was edited after it was applied` | An applied SQL file changed | Stop. Restore the original file in a PR; it must match its pin in `drizzle/migration-hashes.json` ([database migrations](database-migrations.md#rules)) |
| `PROBLEM: … not in this checkout` | The database is ahead of `main` | Stop. Find which branch migrated production |
| `Target: file:…` or an unexpected host | Wrong environment | Stop. Repeat step 3 in a new terminal |

### 5. Back up and migrate (only when migrations are pending)

```bash
BACKUP="mbkp-$(date -u +%Y%m%d-%H%M)-${RELEASE_SHA:0:7}"
turso db create "$BACKUP" --from-db metsanilo-production --wait
RELEASE_PREFLIGHT=true node --env-file=.env.production.local node_modules/tsx/dist/cli.mjs scripts/preflight.ts
npm run db:migrate:production
npm run db:status:production -- --require-current
```

- The backup is required before every migration. Keep it 14 days ([operations](operations.md#backups)).
- Preflight must print `Environment and credential preflight passed for remote database`. If it reports availability duplicates (migration 0044) or inconsistent harvest links (migration 0053), stop and resolve them as described in [database migrations](database-migrations.md#migration-notes).
- `Credential invariant check failed` means a real account problem: reset that user's temporary password in Users. `Database preflight failed` means the script could not read the database: check the target and token, and never reset a password for it.
- The last command must print `Database schema is current.` and exit 0. If it does not, do not deploy: go to [if a migration fails](#if-a-migration-fails).

### 6. Deploy without moving the domain

```bash
DEPLOY_URL=$(vercel deploy --prod --skip-domain --yes \
  --build-env RELEASE_COMMIT_SHA="$RELEASE_SHA" \
  --env RELEASE_COMMIT_SHA="$RELEASE_SHA")
echo "$DEPLOY_URL"
vercel inspect "$DEPLOY_URL" --wait --timeout 5m
```

`--skip-domain` builds a production deployment but leaves `metsanilo.vercel.app` on the old one, so a broken build never reaches users. `vercel inspect` must end in status `Ready`. If the build failed, read `vercel inspect "$DEPLOY_URL" --logs`, fix in a PR, and restart from step 1; the database is already migrated, which is safe because migrations are backward compatible.

Optionally check the deployment before users see it:

```bash
curl -fsS "$DEPLOY_URL/api/health"; echo
```

A `401` here is Vercel Deployment Protection on the generated URL, not a failure; the check after promotion is the one that counts.

### 7. Assign the canonical alias and prove it moved

```bash
vercel promote "$DEPLOY_URL" --yes
LIVE=$(curl -fsS https://metsanilo.vercel.app/api/health)
echo "$LIVE"
echo "$LIVE" | grep -q "\"commit\":\"$RELEASE_SHA\"" && echo "ALIAS OK" || echo "STOP: alias serves another commit"
```

Promotion moves the domain by itself, because `metsanilo.vercel.app` is attached to the project ([one-time setup](#one-time-setup-owner), step 5). The health response must contain `"status":"ok"`, `"environment":"production"`, and the release commit. `vercel promote` also clears the state left by an earlier `vercel rollback`, which otherwise keeps every new production deployment off the domain.

### 8. Smoke test

Check what the release touched, at minimum:

- `https://metsanilo.vercel.app/fi` and `/en` load, and the reservation form shows availability.
- Admin sign-in works; the orders list and one order detail open.
- Each area named in the release's PRs works for one safe read. Do not create real orders or customers; if a write is needed, use one that can be undone and record it.
- If the release changed automation, start one run from the Dashboard and check its `automation.run_started` audit entry ([decision 0006](../decisions/0006-manual-time-based-automation.md)).

### 9. Record the release and clean up

```bash
TAG="prod-$(date -u +%Y%m%d-%H%M)"
git tag "$TAG" "$RELEASE_SHA" && git push origin "$TAG"
gh release create "$TAG" --target "$RELEASE_SHA" --title "Production $TAG" --generate-notes \
  --notes "Deployment: $DEPLOY_URL. Backup: ${BACKUP:-none}. Migrations: <none or latest tag>."
rm .env.production.local
```

Close the terminal so the temporary database token leaves memory. The GitHub release is the release record: it lists the merged PRs (from their Conventional Commit titles) and lets the next release find `LIVE_SHA` without trusting the health endpoint alone.

## Roll back

**Application only, schema unchanged or backward compatible:**

```bash
vercel rollback <previous-deployment-url> --yes
curl -fsS https://metsanilo.vercel.app/api/health; echo
```

A rollback pins the domain: later production deployments are not aliased until a `vercel promote`. Step 7 always promotes, so the next normal release clears it.

**A new look is live:** go back to "The shop before the redesign" in Storefront → History first. The release before #1140 does not know looks: it shows the old shop, but its theme page does not change the look, so the new one returns with the next release.

**Schema involved:** Vercel rollback never reverts Turso. Prefer a forward fix. Restoring the backup loses every write made after it; that is an incident decision for the owner, see [if a migration fails](#if-a-migration-fails).

## If a migration fails

1. Do not deploy. The live application keeps running on the old code.
2. Run `npm run db:status:production` and save the output with the error (no secrets).
3. If the failed migration is understood and the database is consistent, write a forward repair migration in a PR and release it normally.
4. If data is damaged, the owner decides whether to restore: create a new database from the backup (`turso db create <name> --from-db "$BACKUP"`), point Vercel's `TURSO_DATABASE_URL` at it, deploy, and keep the damaged database for investigation. Writes after the backup are lost.
5. Never edit `__drizzle_migrations` by hand to make a release look complete.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Health commit is `1fa1dbe…` after every release | `RELEASE_COMMIT_SHA` still set in Vercel Production | One-time setup step 1 |
| Health commit is `local` | Deployed without `--env RELEASE_COMMIT_SHA` | Redeploy with step 6 as written |
| Alias serves the old commit after promote | Promoted a different URL, promoted in another Vercel scope, or the domain is not attached to the project | `vercel inspect https://metsanilo.vercel.app` shows the live deployment; check `.vercel/project.json` names project `metsanilo`; check one-time setup step 5; promote `$DEPLOY_URL` again |
| New deployments never reach the domain | An earlier `vercel rollback` | `vercel promote "$DEPLOY_URL" --yes` |
| `TURSO_AUTH_TOKEN is required` or `redacted placeholder` | Sensitive variable pulled empty | Step 3 `export TURSO_AUTH_TOKEN=…` |
| `Remote database operations require production mode` | Ran `db:migrate` instead of `db:migrate:production` | Use the `:production` scripts only |
| Migration reported applied, but the feature fails with a missing column | Migration ran on another database, or was skipped as out of order | `npm run db:status:production`; read the `Target` line and `PROBLEM` lines |
| `db:release` mentioned somewhere | It runs the seed and can reset the bootstrap admin | Never use it for a release; it is for first-time provisioning only |
