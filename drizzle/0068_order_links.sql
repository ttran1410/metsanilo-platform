CREATE TABLE `order_links` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`order_id` text NOT NULL,
	`token` text NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL,
	`review_asked_at` text,
	`review_sent_at` text,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_links_token_unique` ON `order_links` (`token`);--> statement-breakpoint
CREATE UNIQUE INDEX `order_links_shop_order_unique` ON `order_links` (`shop_id`,`order_id`);--> statement-breakpoint
ALTER TABLE `shops` ADD `order_page_visible` integer DEFAULT false NOT NULL;