---
status: current
area: access-control
code:
  - src/lib/permissions.ts
last_verified: 2026-12-19
---

# Role permissions release note (#603)

Role defaults changed, and Users & permissions no longer lists permissions nothing checks. Defaults are not stored, so every existing user gets the new defaults on release; explicit grants and revocations a shop owner made stay as they were. Nothing is granted automatically. Before release, the shop owner reads the per-role changes below, lists the affected users, and decides who needs an explicit grant.

## What each role gains and loses

| Role | Gains | Loses |
| --- | --- | --- |
| ADMIN | Everything, as before | Nothing |
| MANAGER | `orders.pricing` (change agreed item prices), `orders.refund` (record refunds), `catalog.product.copy` | Nothing it could use |
| STAFF | `availability.sold_out` (1-click sold-out lock) | Item price changes and refunds (no longer part of `orders.payment.write`), capacity planning (`availability.write`), review moderation (`reviews.moderate`) |
| CONTENT_CREATOR | Viewing products (`catalog.product.read`), editing product names and descriptions (`catalog.product.copy`), the storefront theme (`theme.manage`) | Nothing it could use |

"Nothing it could use" means the role loses only permissions that no screen or API checked. These now sit in `COMING_SOON_PERMISSIONS` and no longer appear in the editor: `delivery.read`, `delivery.write`, `reviews.write`, `customers.consent.read`, `catalog.package.read`, `cms.read`, `cms.edit`, `cms.publish`. Stored grants of them stay in the database and have no effect.

The media gallery and the theme manager have their own pages (Media and Theme in the admin navigation), so content creators no longer need Settings to reach them.

## Who to review before release

Anyone who could record payments without being a MANAGER or ADMIN could also change item prices and record refunds, and loses both on release. That is every active STAFF user plus anyone given `orders.payment.write` explicitly. Run this read-only query against the production database, with `:shop_id` set to the shop's `SHOP_ID`, to list them:

```sql
SELECT u.role, u.display_name, u.email
FROM users u
LEFT JOIN user_permissions p
  ON p.user_id = u.id AND p.shop_id = u.shop_id AND p.permission = 'orders.payment.write'
WHERE u.shop_id = :shop_id
  AND u.active = 1
  AND u.role IN ('STAFF', 'CONTENT_CREATOR')
  AND (p.granted = 1 OR (u.role = 'STAFF' AND p.id IS NULL))
ORDER BY u.role, u.display_name;
```

For each user listed, grant `orders.pricing` or `orders.refund` in Users & permissions only if they should keep that ability. Also tell STAFF users that capacity planning and review moderation move to managers and content creators.
