CREATE TABLE `chat_topics` (
	`shop_id` text NOT NULL,
	`key` text NOT NULL,
	`question_fi` text,
	`question_en` text,
	`answer_fi` text,
	`answer_en` text,
	`words_json` text DEFAULT '[]' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`shop_id`, `key`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `shops` ADD `chat_promise_fi` text DEFAULT 'Vastaamme yleensä saman päivän aikana.' NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `chat_promise_en` text DEFAULT 'We usually answer the same day.' NOT NULL;