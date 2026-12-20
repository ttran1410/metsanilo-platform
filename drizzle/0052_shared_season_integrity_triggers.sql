-- #477: SQLite cannot add composite foreign keys without rebuilding harvest_seasons and orders,
-- so these triggers keep shared-season links inside one shop and reporting links on the order's product.
CREATE TRIGGER `harvest_seasons_shared_season_same_shop_insert`
BEFORE INSERT ON `harvest_seasons`
WHEN NEW.`shared_season_id` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM `seasons` WHERE `id` = NEW.`shared_season_id` AND `shop_id` = NEW.`shop_id`)
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.shared_season_id must reference a season in the same shop');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_shared_season_same_shop_update`
BEFORE UPDATE OF `shared_season_id`, `shop_id` ON `harvest_seasons`
WHEN NEW.`shared_season_id` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM `seasons` WHERE `id` = NEW.`shared_season_id` AND `shop_id` = NEW.`shop_id`)
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.shared_season_id must reference a season in the same shop');
END;
--> statement-breakpoint
CREATE TRIGGER `seasons_shop_change_with_assignments`
BEFORE UPDATE OF `shop_id` ON `seasons`
WHEN EXISTS (SELECT 1 FROM `harvest_seasons` WHERE `shared_season_id` = NEW.`id` AND `shop_id` <> NEW.`shop_id`)
BEGIN
  SELECT RAISE(ABORT, 'seasons.shop_id must match the shop of its harvest assignments');
END;
--> statement-breakpoint
CREATE TRIGGER `orders_reporting_assignment_consistent_insert`
BEFORE INSERT ON `orders`
WHEN NEW.`reporting_assignment_id` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `harvest_seasons`
    WHERE `id` = NEW.`reporting_assignment_id` AND `shop_id` = NEW.`shop_id` AND `product_id` = NEW.`product_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'orders.reporting_assignment_id must reference a harvest assignment of the same shop and product');
END;
--> statement-breakpoint
CREATE TRIGGER `orders_reporting_assignment_consistent_update`
BEFORE UPDATE OF `reporting_assignment_id`, `shop_id`, `product_id` ON `orders`
WHEN NEW.`reporting_assignment_id` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `harvest_seasons`
    WHERE `id` = NEW.`reporting_assignment_id` AND `shop_id` = NEW.`shop_id` AND `product_id` = NEW.`product_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'orders.reporting_assignment_id must reference a harvest assignment of the same shop and product');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_owner_change_with_reporting_orders`
BEFORE UPDATE OF `shop_id`, `product_id` ON `harvest_seasons`
WHEN EXISTS (
  SELECT 1 FROM `orders`
  WHERE `reporting_assignment_id` = NEW.`id` AND (`shop_id` <> NEW.`shop_id` OR `product_id` <> NEW.`product_id`)
)
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons shop and product must match orders that report to it');
END;
