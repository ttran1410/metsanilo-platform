CREATE TABLE `notification_reads` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`notification_id` text NOT NULL,
	`user_id` text NOT NULL,
	`read_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`notification_id`) REFERENCES `notifications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_reads_notification_user_unique` ON `notification_reads` (`notification_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `notification_reads_shop_user_read_idx` ON `notification_reads` (`shop_id`,`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notification_reads_shop_notification_idx` ON `notification_reads` (`shop_id`,`notification_id`);