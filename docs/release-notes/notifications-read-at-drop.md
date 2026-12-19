---
status: current
area: notifications
code:
  - drizzle/0048_notifications_drop_shared_read_index.sql
  - drizzle/0049_notifications_drop_shared_read_at.sql
last_verified: 2026-12-19
---

# Notifications read_at drop release note (#514)

This release applies migrations 0048 and 0049 together. 0049 drops `notifications.read_at`, which the deployment live today still names in every notification query and insert, including order intake. If the old deployment serves traffic after 0049, the notifications inbox and new reservations fail with `no such column: read_at`.

The owner decided to release both in one window with no traffic. For this release only, change the runbook order so a failed build cannot leave the old code on the migrated database:

1. Steps 1 to 4 as usual.
2. Step 6 first: deploy with `--skip-domain` and wait until `vercel inspect` reports `Ready`. The new code works on the database before and after the migrations. If the build fails, stop: nothing has changed.
3. Step 5: take the backup, then migrate. The backup is the only copy of the legacy shared read values after 0049. `db:status` must then print `Database schema is current.`
4. Step 7 onwards: promote that deployment and check health.

After this release, do not roll back to a deployment from before #634: it breaks notifications and order intake. Recover by promoting a deployment that includes #634 or with a forward fix; restoring the backup loses every write made after it.

Delete this note in a PR once the release is done.
