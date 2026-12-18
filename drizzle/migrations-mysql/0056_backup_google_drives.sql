ALTER TABLE `backup_settings` ADD COLUMN `max_backups` bigint;
--> statement-breakpoint
ALTER TABLE `backup_settings` ADD COLUMN `google_client_id` longtext;
--> statement-breakpoint
ALTER TABLE `backup_settings` ADD COLUMN `google_client_secret` longtext;
--> statement-breakpoint
CREATE TABLE `backup_drive_targets` (
	`id` varchar(191) NOT NULL,
	`name` longtext NOT NULL,
	`auth_type` varchar(64) NOT NULL DEFAULT 'oauth',
	`account_email` longtext,
	`folder_id` longtext NOT NULL DEFAULT ('root'),
	`subfolder` longtext,
	`credentials` longtext NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`last_status` varchar(64),
	`last_error` longtext,
	`last_synced_at` bigint,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `backup_drive_targets_id` PRIMARY KEY(`id`)
);
