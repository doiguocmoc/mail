ALTER TABLE app_settings ADD app_url longtext;--> statement-breakpoint
UPDATE app_settings SET app_name = 'LBK Mail' WHERE app_name = 'Mailflare';
