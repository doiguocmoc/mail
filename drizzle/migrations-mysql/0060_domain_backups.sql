ALTER TABLE `backup_drive_targets` ADD COLUMN `domain_id` varchar(191);
--> statement-breakpoint
CREATE INDEX `backup_drive_targets_domain_idx` ON `backup_drive_targets` (`domain_id`);
--> statement-breakpoint
CREATE TABLE `domain_backup_settings` (
	`domain_id` varchar(191) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`schedule_type` varchar(32) NOT NULL DEFAULT 'daily',
	`schedule_value` bigint,
	`max_backups` bigint DEFAULT 7,
	`google_client_id` longtext,
	`google_client_secret` longtext,
	`last_status` varchar(32),
	`last_error` longtext,
	`last_backup_at` bigint,
	`last_filename` longtext,
	`last_size` bigint,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `domain_backup_settings_domain_id` PRIMARY KEY(`domain_id`),
	CONSTRAINT `domain_backup_settings_domain_fk` FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON DELETE CASCADE
);
