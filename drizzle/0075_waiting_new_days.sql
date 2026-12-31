ALTER TABLE `waiting_list_entries` ADD `harvest_id` text REFERENCES harvest_seasons(id);--> statement-breakpoint
ALTER TABLE `waiting_list_entries` ADD `waits_through` text;