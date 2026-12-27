-- #781: the harvest links that decide what is sold stay inside one shop and product, and harvests keep a known
-- status and a positive target. Triggers, because constraints would need a rebuild of availability, orders and harvest_seasons.
CREATE TRIGGER `availability_season_consistent_insert`
BEFORE INSERT ON `availability`
WHEN NEW.`season_id` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM `harvest_seasons` WHERE `id` = NEW.`season_id` AND `shop_id` = NEW.`shop_id` AND `product_id` = NEW.`product_id`)
BEGIN
  SELECT RAISE(ABORT, 'availability.season_id must reference a harvest of the same shop and product');
END;
--> statement-breakpoint
CREATE TRIGGER `availability_season_consistent_update`
BEFORE UPDATE OF `season_id`, `shop_id`, `product_id` ON `availability`
WHEN NEW.`season_id` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM `harvest_seasons` WHERE `id` = NEW.`season_id` AND `shop_id` = NEW.`shop_id` AND `product_id` = NEW.`product_id`)
BEGIN
  SELECT RAISE(ABORT, 'availability.season_id must reference a harvest of the same shop and product');
END;
--> statement-breakpoint
CREATE TRIGGER `orders_season_consistent_insert`
BEFORE INSERT ON `orders`
WHEN NEW.`season_id` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM `harvest_seasons` WHERE `id` = NEW.`season_id` AND `shop_id` = NEW.`shop_id` AND `product_id` = NEW.`product_id`)
BEGIN
  SELECT RAISE(ABORT, 'orders.season_id must reference a harvest of the same shop and product');
END;
--> statement-breakpoint
CREATE TRIGGER `orders_season_consistent_update`
BEFORE UPDATE OF `season_id`, `shop_id`, `product_id` ON `orders`
WHEN NEW.`season_id` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM `harvest_seasons` WHERE `id` = NEW.`season_id` AND `shop_id` = NEW.`shop_id` AND `product_id` = NEW.`product_id`)
BEGIN
  SELECT RAISE(ABORT, 'orders.season_id must reference a harvest of the same shop and product');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_product_same_shop_insert`
BEFORE INSERT ON `harvest_seasons`
WHEN NOT EXISTS (SELECT 1 FROM `products` WHERE `id` = NEW.`product_id` AND `shop_id` = NEW.`shop_id`)
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.product_id must reference a product in the same shop');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_product_same_shop_update`
BEFORE UPDATE OF `product_id`, `shop_id` ON `harvest_seasons`
WHEN NOT EXISTS (SELECT 1 FROM `products` WHERE `id` = NEW.`product_id` AND `shop_id` = NEW.`shop_id`)
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.product_id must reference a product in the same shop');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_owner_change_with_days_or_orders`
BEFORE UPDATE OF `shop_id`, `product_id` ON `harvest_seasons`
WHEN (NEW.`shop_id` <> OLD.`shop_id` OR NEW.`product_id` <> OLD.`product_id`)
  AND (
    EXISTS (SELECT 1 FROM `availability` WHERE `season_id` = OLD.`id` AND (`shop_id` <> NEW.`shop_id` OR `product_id` <> NEW.`product_id`))
    OR EXISTS (SELECT 1 FROM `orders` WHERE `season_id` = OLD.`id` AND (`shop_id` <> NEW.`shop_id` OR `product_id` <> NEW.`product_id`))
  )
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons shop and product must match its days and orders');
END;
--> statement-breakpoint
CREATE TRIGGER `products_shop_change_with_harvests`
BEFORE UPDATE OF `shop_id` ON `products`
WHEN EXISTS (SELECT 1 FROM `harvest_seasons` WHERE `product_id` = OLD.`id` AND `shop_id` <> NEW.`shop_id`)
BEGIN
  SELECT RAISE(ABORT, 'products.shop_id must match the shop of its harvests');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_valid_status_insert`
BEFORE INSERT ON `harvest_seasons`
WHEN NEW.`status` NOT IN ('UPCOMING', 'ACTIVE', 'PAUSED', 'COMPLETED')
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.status is not a known status');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_positive_target_insert`
BEFORE INSERT ON `harvest_seasons`
WHEN NEW.`target_volume_ml` <= 0
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.target_volume_ml must be positive');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_valid_status_update`
BEFORE UPDATE OF `status` ON `harvest_seasons`
WHEN NEW.`status` NOT IN ('UPCOMING', 'ACTIVE', 'PAUSED', 'COMPLETED')
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.status is not a known status');
END;
--> statement-breakpoint
CREATE TRIGGER `harvest_seasons_positive_target_update`
BEFORE UPDATE OF `target_volume_ml` ON `harvest_seasons`
WHEN NEW.`target_volume_ml` <= 0
BEGIN
  SELECT RAISE(ABORT, 'harvest_seasons.target_volume_ml must be positive');
END;
