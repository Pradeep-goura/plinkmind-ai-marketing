-- Safe to run again on a database that already has these tables.
CREATE TABLE IF NOT EXISTS "growth_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"routine" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"report" text,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"email" text,
	"phone" text,
	"website" text,
	"city" text DEFAULT '' NOT NULL,
	"region" text DEFAULT '' NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"post_url" text,
	"post_text" text DEFAULT '' NOT NULL,
	"gaps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"heat" text DEFAULT 'cold' NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"draft" text DEFAULT '' NOT NULL,
	"short_draft" text DEFAULT '' NOT NULL,
	"attachment_id" uuid,
	"follow_ups" integer DEFAULT 0 NOT NULL,
	"last_contact_at" timestamp with time zone,
	"follow_up_at" timestamp with time zone,
	"replied_at" timestamp with time zone,
	"notes" text DEFAULT '' NOT NULL,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outreach_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid,
	"direction" text NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"message_id" text,
	"in_reply_to" text,
	"status" text DEFAULT 'sent' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suppressions" (
	"value" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "extra_resource_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "article" jsonb;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "growth_runs_routine_idx" ON "growth_runs" USING btree ("routine","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "leads_dedupe_idx" ON "leads" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_status_idx" ON "leads" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_kind_idx" ON "leads" USING btree ("kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outreach_lead_idx" ON "outreach_messages" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "outreach_message_id_idx" ON "outreach_messages" USING btree ("message_id");