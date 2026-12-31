CREATE TABLE `berry_purchases` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`record_year` integer NOT NULL,
	`record_number` integer NOT NULL,
	`picker_id` text,
	`seller_name` text NOT NULL,
	`trip_id` text,
	`product_id` text NOT NULL,
	`business_date` text NOT NULL,
	`clean_ml` integer NOT NULL,
	`needs_cleaning_ml` integer NOT NULL,
	`clean_price_cents` integer NOT NULL,
	`needs_cleaning_price_cents` integer,
	`total_cents` integer NOT NULL,
	`recorded_by` text NOT NULL,
	`paid_at` text,
	`paid_on` text,
	`paid_method` text,
	`paid_by` text,
	`cancelled_at` text,
	`cancelled_by` text,
	`cancel_reason` text,
	`idempotency_key` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`picker_id`) REFERENCES `pickers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trip_id`) REFERENCES `picking_trips`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "berry_purchases_valid_litres" CHECK("berry_purchases"."clean_ml" >= 0 AND "berry_purchases"."needs_cleaning_ml" >= 0 AND "berry_purchases"."clean_ml" + "berry_purchases"."needs_cleaning_ml" > 0),
	CONSTRAINT "berry_purchases_positive_total" CHECK("berry_purchases"."total_cents" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `berry_purchases_shop_number_unique` ON `berry_purchases` (`shop_id`,`record_year`,`record_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `berry_purchases_shop_idempotency_unique` ON `berry_purchases` (`shop_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `berry_purchases_open_trip_picker_unique` ON `berry_purchases` (`trip_id`,`picker_id`) WHERE "berry_purchases"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX `berry_purchases_shop_picker_idx` ON `berry_purchases` (`shop_id`,`picker_id`);--> statement-breakpoint
CREATE INDEX `berry_purchases_shop_date_idx` ON `berry_purchases` (`shop_id`,`business_date`);