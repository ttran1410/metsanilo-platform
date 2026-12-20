CREATE TABLE `seasons` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name_fi` text NOT NULL,
	`name_en` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`status` text DEFAULT 'UPCOMING' NOT NULL,
	`notes` text,
	`version` integer DEFAULT 1 NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "seasons_valid_window" CHECK("seasons"."start_date" <= "seasons"."end_date"),
	CONSTRAINT "seasons_valid_status" CHECK("seasons"."status" IN ('UPCOMING', 'ACTIVE', 'PAUSED', 'COMPLETED'))
);
--> statement-breakpoint
CREATE INDEX `seasons_shop_start_idx` ON `seasons` (`shop_id`,`start_date`);--> statement-breakpoint
ALTER TABLE `harvest_seasons` ADD `shared_season_id` text REFERENCES seasons(id);--> statement-breakpoint
ALTER TABLE `harvest_seasons` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `harvest_seasons` ADD `archived_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `harvest_seasons_shop_season_product_unique` ON `harvest_seasons` (`shop_id`,`shared_season_id`,`product_id`) WHERE "harvest_seasons"."shared_season_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `reporting_assignment_id` text REFERENCES harvest_seasons(id);--> statement-breakpoint
CREATE INDEX `orders_shop_reporting_assignment_idx` ON `orders` (`shop_id`,`reporting_assignment_id`);