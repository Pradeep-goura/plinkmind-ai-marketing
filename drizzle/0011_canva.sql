ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "creative" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "canva" jsonb;