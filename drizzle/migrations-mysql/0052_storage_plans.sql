ALTER TABLE users ADD COLUMN storage_plan varchar(32) NOT NULL DEFAULT 'standard';
ALTER TABLE domains ADD COLUMN storage_plan varchar(32) NOT NULL DEFAULT 'standard';
