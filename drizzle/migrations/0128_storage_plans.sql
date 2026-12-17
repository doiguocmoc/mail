ALTER TABLE users ADD storage_plan text NOT NULL DEFAULT 'standard';
ALTER TABLE domains ADD storage_plan text NOT NULL DEFAULT 'standard';
