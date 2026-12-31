ALTER TABLE `notifications` ADD `picker_id` text;--> statement-breakpoint
ALTER TABLE `pickers` ADD `language` text;--> statement-breakpoint
ALTER TABLE `pickers` ADD `pending_answers_json` text;--> statement-breakpoint
ALTER TABLE `pickers` ADD `pending_at` text;--> statement-breakpoint
ALTER TABLE `pickers` ADD `application_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `pickers_shop_application_key_unique` ON `pickers` (`shop_id`,`application_key`);--> statement-breakpoint
ALTER TABLE `shops` ADD `pickers_visible` integer DEFAULT false NOT NULL;