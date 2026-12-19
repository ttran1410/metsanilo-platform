---
status: current
area: access
code:
  - src/lib/permissions.ts
  - src/domain/access.ts
  - src/domain/user-target-rules.ts
last_verified: 2026-12-19
---

# ADR-0007: One shop, four roles, and per-user permission grants

## Status

Accepted (partly in force). The Basic-auth gate in the original decision is superseded by Better Auth (ADR-0004). Multi-shop operation is future work (see `docs/roadmap/backlog.md`).

## Context

The pilot needed a usable release fast, so it was scoped to one shop with a small role model. Later, per-user feature grants replaced the shared Manager gate.

## Decision

- One shop (`SHOP_ID`). No tenant switcher, platform console, provisioning, or subscriptions.
- Roles: `ADMIN` (shop owner), `MANAGER`, `STAFF`, `CONTENT_CREATOR`. External pickers are not users.
- Permissions are feature-level codes, checked on the server. Hiding something in the client is only a convenience.
- Each role has default grants (`defaultPermissionsForRole`). Users can receive more or fewer grants on top of the defaults. `ADMIN` has all permissions. `MANAGER` has all except `orders.delete` and `audit.export`.
- A Manager cannot create Admin users or change permissions for Admin or Manager targets.
- Codes in `COMING_SOON_PERMISSIONS` are placeholders. Nothing checks them yet.
- Creating users and changing grants is audited.

## Consequences

- Admin and Manager can create, approve, and mark paid records they created. This is a pilot choice, not a separation-of-duties guarantee.
- Defaults have moved since the private decision (issue #603 moved some work out of Staff). Treat the code as the source of truth for defaults.

## Code evidence

- `src/lib/permissions.ts`
- `src/domain/user-target-rules.ts`
- `tests/admin-route-permission-contract.test.ts`
- `tests/admin-portal-permissions.test.ts`

Ported from private requirements decisions 0005 and 0009 on 2026-12-19.
