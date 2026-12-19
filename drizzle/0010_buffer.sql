ALTER TABLE "ad_projects" ADD COLUMN IF NOT EXISTS "buffer_channels" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "buffer_posts" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;