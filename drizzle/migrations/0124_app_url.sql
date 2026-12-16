ALTER TABLE app_settings ADD app_url text;
UPDATE app_settings SET app_name = 'LBK Mail' WHERE app_name = 'Mailflare';
