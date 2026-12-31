CREATE TABLE `waiting_list_refused_links` (
	`shop_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`refused_by` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`entry_id`, `conversation_id`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entry_id`) REFERENCES `waiting_list_entries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `waiting_list_refused_links_conversation_idx` ON `waiting_list_refused_links` (`conversation_id`);