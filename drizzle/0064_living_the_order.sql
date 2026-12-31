CREATE TABLE `pickers` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`mobile` text NOT NULL,
	`town` text NOT NULL,
	`weekdays` integer DEFAULT false NOT NULL,
	`evenings` integer DEFAULT false NOT NULL,
	`weekends` integer DEFAULT false NOT NULL,
	`has_car` integer NOT NULL,
	`experience` text NOT NULL,
	`message` text,
	`note` text,
	`status` text DEFAULT 'NEW' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "pickers_valid_status" CHECK("pickers"."status" IN ('NEW', 'CALLED', 'TEAM', 'DECLINED')),
	CONSTRAINT "pickers_valid_experience" CHECK("pickers"."experience" IN ('OFTEN', 'SOMETIMES', 'NEVER'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pickers_shop_mobile_unique` ON `pickers` (`shop_id`,`mobile`);--> statement-breakpoint
CREATE INDEX `pickers_shop_status_idx` ON `pickers` (`shop_id`,`status`);