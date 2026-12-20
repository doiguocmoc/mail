DROP TABLE IF EXISTS email_client_messages;--> statement-breakpoint
DROP TABLE IF EXISTS email_client_folders;--> statement-breakpoint
DROP TABLE IF EXISTS email_client_accounts;--> statement-breakpoint
DELETE FROM plugin_states WHERE plugin_id = 'email-client';
