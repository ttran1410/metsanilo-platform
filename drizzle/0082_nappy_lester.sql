ALTER TABLE `conversations` ADD `unanswered_since` text;--> statement-breakpoint
ALTER TABLE `shops` ADD `chat_answer_days` text DEFAULT '1234567' NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `chat_answer_from` text DEFAULT '08:00' NOT NULL;--> statement-breakpoint
ALTER TABLE `shops` ADD `chat_answer_to` text DEFAULT '20:00' NOT NULL;