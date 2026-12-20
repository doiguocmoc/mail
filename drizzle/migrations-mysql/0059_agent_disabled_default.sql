ALTER TABLE `app_settings` MODIFY COLUMN `agent_enabled` boolean NOT NULL DEFAULT false;--> statement-breakpoint
UPDATE `app_settings` SET `agent_enabled` = false WHERE `agent_provider` IS NULL AND `agent_api_key` IS NULL;
