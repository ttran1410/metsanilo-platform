CREATE TABLE `page_visit_counts` (
	`shop_id` text NOT NULL,
	`day` text NOT NULL,
	`page` text NOT NULL,
	`source` text NOT NULL,
	`product_id` text DEFAULT '' NOT NULL,
	`visits` integer NOT NULL,
	PRIMARY KEY(`shop_id`, `day`, `page`, `source`, `product_id`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `shops` ADD `visit_counting_enabled` integer DEFAULT false NOT NULL;