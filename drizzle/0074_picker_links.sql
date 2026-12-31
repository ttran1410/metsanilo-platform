ALTER TABLE `pickers` ADD `link_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `pickers_link_token_unique` ON `pickers` (`link_token`);