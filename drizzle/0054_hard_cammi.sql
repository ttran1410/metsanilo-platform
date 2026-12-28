ALTER TABLE `order_payments` ADD `idempotency_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `order_payments_shop_idempotency_unique` ON `order_payments` (`shop_id`,`idempotency_key`);