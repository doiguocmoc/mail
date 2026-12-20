ALTER TABLE "app_settings" ALTER COLUMN "agent_enabled" SET DEFAULT false;--> statement-breakpoint
UPDATE "app_settings" SET "agent_enabled" = false WHERE "agent_provider" IS NULL AND "agent_api_key" IS NULL;
