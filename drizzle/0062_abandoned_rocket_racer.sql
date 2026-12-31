ALTER TABLE `shops` ADD `storefront_look` text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE `storefront_theme_versions` ADD `look_key` text DEFAULT 'classic' NOT NULL;