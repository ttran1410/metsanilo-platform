ALTER TABLE `orders` ADD `entry_point` text;--> statement-breakpoint
ALTER TABLE `shops` ADD `chat_orders_enabled` integer DEFAULT false NOT NULL;