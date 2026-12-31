CREATE TABLE `request_limit_keys` (
	`shop_id` text NOT NULL,
	`day` text NOT NULL,
	`key` text NOT NULL,
	PRIMARY KEY(`shop_id`, `day`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `request_limits` (
	`shop_id` text NOT NULL,
	`day` text NOT NULL,
	`kind` text NOT NULL,
	`visitor_hash` text NOT NULL,
	`window_start` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`shop_id`, `day`, `kind`, `visitor_hash`, `window_start`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action
);
