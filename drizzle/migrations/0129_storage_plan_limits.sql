ALTER TABLE app_settings ADD plan_standard_bytes integer;
ALTER TABLE app_settings ADD plan_pro_bytes integer;
ALTER TABLE app_settings ADD plan_max_bytes integer;
ALTER TABLE users ADD storage_limit_bytes integer;
