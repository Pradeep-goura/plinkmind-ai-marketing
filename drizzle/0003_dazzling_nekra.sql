-- Safe to run again on a database that already has these tables.
CREATE TABLE IF NOT EXISTS "cmo_missions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"goal" text NOT NULL,
	"source" text DEFAULT 'app' NOT NULL,
	"status" text DEFAULT 'planning' NOT NULL,
	"plan" jsonb,
	"feedback" text,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"report" text,
	"starts_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cmo_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mission_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"title" text NOT NULL,
	"format" text NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"brief" text DEFAULT '' NOT NULL,
	"pillar" text DEFAULT '' NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"linkedin_text" text DEFAULT '' NOT NULL,
	"hashtags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"on_image_text" text DEFAULT '' NOT NULL,
	"image_prompt" text DEFAULT '' NOT NULL,
	"scenes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"resource_id" uuid,
	"video_project_id" uuid,
	"status" text DEFAULT 'planned' NOT NULL,
	"review_notes" text,
	"revisions" integer DEFAULT 0 NOT NULL,
	"scheduled_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"results" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"metrics" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cmo_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mission_id" uuid,
	"kind" text NOT NULL,
	"question" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"answer" text,
	"resource_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wa_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"direction" text NOT NULL,
	"wa_id" text,
	"kind" text DEFAULT 'text' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cmo_posts" ADD CONSTRAINT "cmo_posts_mission_id_cmo_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."cmo_missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cmo_requests" ADD CONSTRAINT "cmo_requests_mission_id_cmo_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."cmo_missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cmo_posts_mission_idx" ON "cmo_posts" USING btree ("mission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cmo_posts_status_idx" ON "cmo_posts" USING btree ("status");