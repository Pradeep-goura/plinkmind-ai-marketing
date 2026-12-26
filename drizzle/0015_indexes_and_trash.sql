CREATE TABLE IF NOT EXISTS "trash" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"rows" jsonb NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX IF EXISTS "cmo_posts_status_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "resources_category_idx";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trash_created_idx" ON "trash" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_messages_conversation_idx" ON "chat_messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cmo_missions_project_idx" ON "cmo_missions" USING btree ("ad_project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cmo_missions_status_idx" ON "cmo_missions" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cmo_requests_mission_idx" ON "cmo_requests" USING btree ("mission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_versions_content_idx" ON "content_versions" USING btree ("content_id","version");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversations_agent_idx" ON "conversations" USING btree ("agent_id","updated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metrics_campaign_idx" ON "metrics" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metrics_import_idx" ON "metrics" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_versions_resource_idx" ON "resource_versions" USING btree ("resource_id","version");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resources_campaign_idx" ON "resources" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_dependencies_depends_idx" ON "task_dependencies" USING btree ("depends_on_task_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_agent_idx" ON "tasks" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_projects_campaign_idx" ON "video_projects" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_projects_updated_idx" ON "video_projects" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wa_messages_wa_id_idx" ON "wa_messages" USING btree ("wa_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wa_messages_status_idx" ON "wa_messages" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "weekly_campaigns_opportunity_idx" ON "weekly_campaigns" USING btree ("opportunity_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workflows_campaign_idx" ON "workflows" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workflows_conversation_idx" ON "workflows" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workflows_created_idx" ON "workflows" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cmo_posts_status_idx" ON "cmo_posts" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resources_category_idx" ON "resources" USING btree ("category","updated_at");