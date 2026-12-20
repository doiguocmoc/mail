UPDATE `app_settings` SET `agent_enabled` = 0 WHERE `agent_provider` IS NULL AND `agent_api_key` IS NULL;
