CREATE TABLE `customer_identity_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`identifier_type` text NOT NULL,
	`identifier_hash` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_identity_keys_shop_identifier_unique` ON `customer_identity_keys` (`shop_id`,`identifier_type`,`identifier_hash`);--> statement-breakpoint
CREATE INDEX `customer_identity_keys_shop_customer_idx` ON `customer_identity_keys` (`shop_id`,`customer_id`);--> statement-breakpoint
CREATE TABLE `order_customer_identity_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`order_id` text NOT NULL,
	`reason` text NOT NULL,
	`candidate_ids_json` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`resolved_at` text,
	`resolved_by` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_customer_identity_reviews_shop_order_unique` ON `order_customer_identity_reviews` (`shop_id`,`order_id`);--> statement-breakpoint
CREATE INDEX `order_customer_identity_reviews_shop_status_idx` ON `order_customer_identity_reviews` (`shop_id`,`status`);--> statement-breakpoint
ALTER TABLE `customers` ADD `street_address` text;--> statement-breakpoint
ALTER TABLE `customers` ADD `postal_code` text;--> statement-breakpoint
ALTER TABLE `customers` ADD `city` text;--> statement-breakpoint
ALTER TABLE `customers` ADD `preferred_fulfillment_method` text;--> statement-breakpoint
ALTER TABLE `customers` ADD `preferred_language` text;--> statement-breakpoint
ALTER TABLE `customers` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `customers` ADD `consent_version` integer DEFAULT 1 NOT NULL;