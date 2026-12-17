ALTER TABLE users ADD COLUMN storage_plan text NOT NULL DEFAULT 'standard';
ALTER TABLE domains ADD COLUMN storage_plan text NOT NULL DEFAULT 'standard';
