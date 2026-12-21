ALTER TABLE "backup_drive_targets" ADD COLUMN "domain_id" text REFERENCES "domains"("id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX "backup_drive_targets_domain_idx" ON "backup_drive_targets" ("domain_id");
--> statement-breakpoint
CREATE TABLE "domain_backup_settings" (
	"domain_id" text PRIMARY KEY NOT NULL REFERENCES "domains"("id") ON DELETE CASCADE,
	"enabled" boolean DEFAULT false NOT NULL,
	"schedule_type" text DEFAULT 'daily' NOT NULL,
	"schedule_value" bigint,
	"max_backups" bigint DEFAULT 7,
	"google_client_id" text,
	"google_client_secret" text,
	"last_status" text,
	"last_error" text,
	"last_backup_at" bigint,
	"last_filename" text,
	"last_size" bigint,
	"updated_at" bigint NOT NULL
);
