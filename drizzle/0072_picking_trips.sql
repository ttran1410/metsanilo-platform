CREATE TABLE `picking_trip_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`trip_id` text NOT NULL,
	`picker_id` text NOT NULL,
	`answer` text NOT NULL,
	`answered_at` text NOT NULL,
	`agreed_date` text,
	`agreed_start_time` text,
	`agreed_end_time` text,
	`agreed_place` text,
	`agreed_clean_cents` integer,
	`agreed_needs_cleaning_cents` integer,
	`source` text NOT NULL,
	`recorded_by` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trip_id`) REFERENCES `picking_trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`picker_id`) REFERENCES `pickers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "picking_trip_answers_valid_answer" CHECK("picking_trip_answers"."answer" IN ('COMING', 'NOT_COMING', 'ASKED_AGAIN')),
	CONSTRAINT "picking_trip_answers_valid_source" CHECK("picking_trip_answers"."source" IN ('STAFF', 'PICKER'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `picking_trip_answers_trip_picker_unique` ON `picking_trip_answers` (`trip_id`,`picker_id`);--> statement-breakpoint
CREATE INDEX `picking_trip_answers_shop_picker_idx` ON `picking_trip_answers` (`shop_id`,`picker_id`);--> statement-breakpoint
CREATE TABLE `picking_trips` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`product_id` text NOT NULL,
	`business_date` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`meeting_place` text NOT NULL,
	`places` integer NOT NULL,
	`clean_cents` integer NOT NULL,
	`needs_cleaning_cents` integer,
	`status` text DEFAULT 'PLANNED' NOT NULL,
	`cancelled_at` text,
	`idempotency_key` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "picking_trips_valid_status" CHECK("picking_trips"."status" IN ('PLANNED', 'CANCELLED')),
	CONSTRAINT "picking_trips_valid_places" CHECK("picking_trips"."places" BETWEEN 1 AND 99),
	CONSTRAINT "picking_trips_valid_time" CHECK("picking_trips"."start_time" < "picking_trips"."end_time"),
	CONSTRAINT "picking_trips_valid_prices" CHECK("picking_trips"."clean_cents" BETWEEN 1 AND 10000 AND ("picking_trips"."needs_cleaning_cents" IS NULL OR "picking_trips"."needs_cleaning_cents" BETWEEN 1 AND "picking_trips"."clean_cents"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `picking_trips_shop_idempotency_unique` ON `picking_trips` (`shop_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `picking_trips_shop_date_idx` ON `picking_trips` (`shop_id`,`business_date`);