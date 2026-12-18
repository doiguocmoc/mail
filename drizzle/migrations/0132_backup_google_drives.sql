ALTER TABLE backup_settings ADD COLUMN max_backups integer;
--> statement-breakpoint
ALTER TABLE backup_settings ADD COLUMN google_client_id text;
--> statement-breakpoint
ALTER TABLE backup_settings ADD COLUMN google_client_secret text;
--> statement-breakpoint
CREATE TABLE `backup_drive_targets` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`auth_type` text DEFAULT 'oauth' NOT NULL,
	`account_email` text,
	`folder_id` text DEFAULT 'root' NOT NULL,
	`subfolder` text,
	`credentials` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_status` text,
	`last_error` text,
	`last_synced_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
