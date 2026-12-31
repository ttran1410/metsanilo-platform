CREATE TABLE `waiting_list_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`product_id` text NOT NULL,
	`package_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`fulfillment_date` text,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`language` text NOT NULL,
	`asked_at` text,
	`no_answer_at` text,
	`asked_via` text,
	`asked_other_day` integer DEFAULT false NOT NULL,
	`asked_message_id` text,
	`archived_at` text,
	`order_id` text,
	`conversation_id` text,
	`source` text NOT NULL,
	`created_by` text,
	`idempotency_key` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`package_id`) REFERENCES `packages`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "waiting_list_entries_positive_quantity" CHECK("waiting_list_entries"."quantity" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `waiting_list_entries_shop_idempotency_unique` ON `waiting_list_entries` (`shop_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `waiting_list_entries_open_place_unique` ON `waiting_list_entries` (`shop_id`,`phone`,`product_id`,`fulfillment_date`) WHERE "waiting_list_entries"."archived_at" is null;--> statement-breakpoint
CREATE INDEX `waiting_list_entries_shop_phone_idx` ON `waiting_list_entries` (`shop_id`,`phone`);--> statement-breakpoint
CREATE INDEX `waiting_list_entries_shop_product_date_idx` ON `waiting_list_entries` (`shop_id`,`product_id`,`fulfillment_date`);--> statement-breakpoint
ALTER TABLE `shops` ADD `waiting_list_visible` integer DEFAULT false NOT NULL;