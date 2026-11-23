-- Safe to run on a database that already has some of these tables, from an earlier update.
ALTER TABLE "ad_projects" ADD COLUMN IF NOT EXISTS "log" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ad_projects" ADD COLUMN IF NOT EXISTS "creators" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ads" ADD COLUMN IF NOT EXISTS "creator_id" text;