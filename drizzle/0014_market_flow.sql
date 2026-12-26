ALTER TABLE "ad_projects" ADD COLUMN IF NOT EXISTS "market" jsonb;--> statement-breakpoint
ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "virality" jsonb;