ALTER TABLE "video_projects" ADD COLUMN IF NOT EXISTS "voice" text;--> statement-breakpoint
ALTER TABLE "video_projects" ADD COLUMN IF NOT EXISTS "captions" jsonb;