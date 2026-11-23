-- Safe to run on a database that already has some of these tables, from an earlier update.
CREATE TABLE IF NOT EXISTS "ad_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"brand" jsonb,
	"research" jsonb,
	"competitor_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"learnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"meta" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"parent_ad_id" uuid,
	"format" text NOT NULL,
	"template" text DEFAULT 'bold' NOT NULL,
	"persona" text DEFAULT '' NOT NULL,
	"angle" text DEFAULT '' NOT NULL,
	"hook" text DEFAULT '' NOT NULL,
	"headline" text DEFAULT '' NOT NULL,
	"primary_text" text DEFAULT '' NOT NULL,
	"cta" text DEFAULT 'LEARN_MORE' NOT NULL,
	"visual" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"image_prompt" text DEFAULT '' NOT NULL,
	"resource_id" uuid,
	"video_project_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"meta_ad_id" text,
	"meta_creative_id" text,
	"metrics" jsonb,
	"verdict" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_clips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"scene_index" integer NOT NULL,
	"prompt" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"duration_sec" integer NOT NULL,
	"aspect_ratio" text NOT NULL,
	"status" text DEFAULT 'generating' NOT NULL,
	"external_id" text,
	"poll_url" text,
	"result_url" text,
	"resource_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ads" ADD CONSTRAINT "ads_project_id_ad_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."ad_projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_clips" ADD CONSTRAINT "video_clips_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ads_project_idx" ON "ads" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ads_status_idx" ON "ads" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_clips_project_idx" ON "video_clips" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_clips_status_idx" ON "video_clips" USING btree ("status");