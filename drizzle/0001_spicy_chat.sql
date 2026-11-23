CREATE TABLE "video_clips" (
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
ALTER TABLE "video_clips" ADD CONSTRAINT "video_clips_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "video_clips_project_idx" ON "video_clips" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "video_clips_status_idx" ON "video_clips" USING btree ("status");