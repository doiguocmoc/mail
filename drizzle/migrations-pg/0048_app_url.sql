ALTER TABLE app_settings ADD COLUMN app_url text;--> statement-breakpoint
UPDATE app_settings SET app_name = 'LBK Mail' WHERE app_name = 'Mailflare';
