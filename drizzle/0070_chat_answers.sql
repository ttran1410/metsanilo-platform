CREATE TABLE `chat_daily_counts` (
	`shop_id` text NOT NULL,
	`day` text NOT NULL,
	`topic` text NOT NULL,
	`asked` integer DEFAULT 0 NOT NULL,
	`helped` integer DEFAULT 0 NOT NULL,
	`not_helped` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`shop_id`, `day`, `topic`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `chat_unknown_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`language` text NOT NULL,
	`text` text NOT NULL,
	`count` integer DEFAULT 1 NOT NULL,
	`first_day` text NOT NULL,
	`last_asked_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_unknown_questions_shop_language_text_unique` ON `chat_unknown_questions` (`shop_id`,`language`,`text`);--> statement-breakpoint
CREATE INDEX `chat_unknown_questions_shop_first_day_idx` ON `chat_unknown_questions` (`shop_id`,`first_day`);--> statement-breakpoint
ALTER TABLE `shops` ADD `chat_enabled` integer DEFAULT false NOT NULL;