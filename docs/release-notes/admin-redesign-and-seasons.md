---
status: current
area: release
code:
  - src/domain/order-intake.ts
  - src/domain/customer-levels.ts
  - src/domain/season-mapping.ts
  - drizzle/0053_harvest_link_integrity_triggers.sql
  - drizzle/0060_cold_firebrand.sql
last_verified: 2026-12-30
---

# Admin redesign and shared seasons release note (#939, #476)

This release applies migrations 0051 to 0060. They only add, so the normal order of the [runbook](../engineering/release.md) applies: back up, check, migrate, deploy, promote. Keep `SHARED_SEASONS_ENFORCED` off.

## Check before the release

- **Paused harvests.** A paused harvest or season stops selling as soon as the new code is live, with the switch off too. The earlier code ignored the pause. Look for paused harvests with days still open.
- **Pickup place.** Customers see the default pickup location from Settings, not the shop's own pickup fields. Compare the two.
- **Reports.** Payments and refunds count on the day they were recorded, and sales are net of refunds, so figures of past periods change. Export what bookkeeping needs first.

## Check after the release

- **Customer levels.** VIP was 20 litres in total. It is now 5 handed-over orders or 50 litres within 24 months, and can be changed in Settings.
- **Settings.** The country is Finland and the usual city Pori until somebody changes them.
- **Open admin tabs.** Ask staff to reload: the earlier pages cannot record payments or delete orders on the new API.
- **Seasons.** Map the existing harvests into a season as a separate step with its own backup ([operations](../engineering/operations.md#mapping-harvest-seasons-to-shared-seasons)), then review the orders without a season.

## Going back

Returning to the earlier deployment is safe until somebody uses the new season functions. After that it would sell harvests that are paused or archived, so prefer a forward fix.

Delete this note in a PR once the release is done.
