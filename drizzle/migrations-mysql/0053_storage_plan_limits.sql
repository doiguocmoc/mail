ALTER TABLE app_settings ADD COLUMN plan_standard_bytes bigint;
ALTER TABLE app_settings ADD COLUMN plan_pro_bytes bigint;
ALTER TABLE app_settings ADD COLUMN plan_max_bytes bigint;
ALTER TABLE users ADD COLUMN storage_limit_bytes bigint;
