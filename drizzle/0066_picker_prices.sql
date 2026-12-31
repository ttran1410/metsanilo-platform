CREATE TABLE `picker_prices` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`product_id` text NOT NULL,
	`clean_cents` integer,
	`needs_cleaning_cents` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "picker_prices_valid" CHECK(("picker_prices"."clean_cents" IS NULL OR "picker_prices"."clean_cents" BETWEEN 1 AND 10000) AND ("picker_prices"."needs_cleaning_cents" IS NULL OR ("picker_prices"."clean_cents" IS NOT NULL AND "picker_prices"."needs_cleaning_cents" BETWEEN 1 AND "picker_prices"."clean_cents")))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `picker_prices_shop_product_unique` ON `picker_prices` (`shop_id`,`product_id`);--> statement-breakpoint
ALTER TABLE `shops` ADD `picker_clean_fi` text DEFAULT 'Kypsiä ja ehjiä, ei juuri lehtiä.' NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `picker_clean_en` text DEFAULT 'Ripe and whole, almost no leaves.' NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `picker_needs_cleaning_fi` text DEFAULT 'Hyviä marjoja, mukana lehtiä tai raakoja marjoja.' NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `picker_needs_cleaning_en` text DEFAULT 'Good berries, with some leaves or unripe ones.' NOT NULL;