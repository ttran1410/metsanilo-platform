CREATE TABLE `channel_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`channel` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`display_name` text NOT NULL,
	`status` text DEFAULT 'CONNECTED' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "channel_accounts_valid_status" CHECK("channel_accounts"."status" IN ('CONNECTED', 'PAUSED', 'ERROR'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `channel_accounts_shop_channel_external_unique` ON `channel_accounts` (`shop_id`,`channel`,`external_id`);--> statement-breakpoint
CREATE TABLE `channel_contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`channel_account_id` text NOT NULL,
	`external_id` text,
	`phone` text,
	`display_name` text,
	`customer_id` text,
	`link_status` text DEFAULT 'UNLINKED' NOT NULL,
	`linked_by` text,
	`linked_at` text,
	`blocked_at` text,
	`blocked_by` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`channel_account_id`) REFERENCES `channel_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "channel_contacts_valid_link_status" CHECK("channel_contacts"."link_status" IN ('UNLINKED', 'SUGGESTED', 'LINKED'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `channel_contacts_account_external_unique` ON `channel_contacts` (`channel_account_id`,`external_id`) WHERE "channel_contacts"."external_id" is not null;--> statement-breakpoint
CREATE INDEX `channel_contacts_shop_phone_idx` ON `channel_contacts` (`shop_id`,`phone`);--> statement-breakpoint
CREATE INDEX `channel_contacts_shop_customer_idx` ON `channel_contacts` (`shop_id`,`customer_id`);--> statement-breakpoint
CREATE TABLE `conversation_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`order_id` text NOT NULL,
	`linked_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversation_orders_conversation_order_unique` ON `conversation_orders` (`conversation_id`,`order_id`);--> statement-breakpoint
CREATE INDEX `conversation_orders_shop_order_idx` ON `conversation_orders` (`shop_id`,`order_id`);--> statement-breakpoint
CREATE TABLE `conversation_reads` (
	`shop_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`last_read_message_id` text NOT NULL,
	`read_at` text NOT NULL,
	PRIMARY KEY(`conversation_id`, `user_id`),
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`assigned_user_id` text,
	`waiting_since` text,
	`snoozed_until` text,
	`reminded_at` text,
	`closed_at` text,
	`closed_by` text,
	`last_inbound_at` text,
	`last_message_at` text NOT NULL,
	`last_message_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `channel_contacts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "conversations_valid_status" CHECK("conversations"."status" IN ('OPEN', 'SNOOZED', 'CLOSED'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_contact_unique` ON `conversations` (`contact_id`);--> statement-breakpoint
CREATE INDEX `conversations_shop_status_waiting_idx` ON `conversations` (`shop_id`,`status`,`waiting_since`);--> statement-breakpoint
CREATE INDEX `conversations_shop_status_last_message_idx` ON `conversations` (`shop_id`,`status`,`last_message_at`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`channel_account_id` text NOT NULL,
	`direction` text NOT NULL,
	`type` text NOT NULL,
	`body` text,
	`meta_json` text,
	`reply_to_message_id` text,
	`provider_message_id` text,
	`idempotency_key` text,
	`sent_via` text,
	`actor` text,
	`status` text NOT NULL,
	`error_code` text,
	`sent_at` text NOT NULL,
	`created_at` text NOT NULL,
	`edited_at` text,
	`deleted_at` text,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`channel_account_id`) REFERENCES `channel_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "messages_valid_direction" CHECK("messages"."direction" IN ('IN', 'OUT', 'INTERNAL')),
	CONSTRAINT "messages_valid_type" CHECK("messages"."type" IN ('TEXT', 'IMAGE', 'AUDIO', 'VIDEO', 'DOCUMENT', 'STICKER', 'LOCATION', 'CONTACT', 'NOTE', 'CALL', 'BOT_SUMMARY', 'UNSUPPORTED')),
	CONSTRAINT "messages_valid_sent_via" CHECK("messages"."sent_via" IS NULL OR "messages"."sent_via" IN ('INBOX', 'PHONE_APP', 'META_INBOX')),
	CONSTRAINT "messages_valid_status" CHECK("messages"."status" IN ('RECEIVED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNKNOWN'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_account_provider_unique` ON `messages` (`channel_account_id`,`provider_message_id`) WHERE "messages"."provider_message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `messages_shop_idempotency_unique` ON `messages` (`shop_id`,`idempotency_key`) WHERE "messages"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX `messages_conversation_sent_idx` ON `messages` (`conversation_id`,`sent_at`,`id`);--> statement-breakpoint
CREATE INDEX `messages_conversation_created_idx` ON `messages` (`conversation_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `messages_shop_created_idx` ON `messages` (`shop_id`,`created_at`);