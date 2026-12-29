CREATE TABLE `customer_distinct_pairs` (
	`shop_id` text NOT NULL,
	`customer_a_id` text NOT NULL,
	`customer_b_id` text NOT NULL,
	`reason` text NOT NULL,
	`decided_by` text NOT NULL,
	`decided_at` text NOT NULL,
	PRIMARY KEY(`shop_id`, `customer_a_id`, `customer_b_id`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_a_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_b_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `shops` ADD `customer_level_period_months` integer DEFAULT 24;--> statement-breakpoint
ALTER TABLE `shops` ADD `vip_min_orders` integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `vip_min_volume_ml` integer DEFAULT 50000 NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `regular_min_orders` integer DEFAULT 3 NOT NULL;