-- Weekly campaigns: the business profile, scored ideas, one campaign per company per week, and the owner's decisions.
CREATE TABLE IF NOT EXISTS "business_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_project_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"profile" jsonb NOT NULL,
	"seo" jsonb NOT NULL,
	"funnel" jsonb NOT NULL,
	"funnel_gaps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cmo_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"offer" text DEFAULT '' NOT NULL,
	"audience" text DEFAULT '' NOT NULL,
	"impact" integer NOT NULL,
	"confidence" integer NOT NULL,
	"ease" integer NOT NULL,
	"days_to_revenue" integer NOT NULL,
	"score" double precision NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "weekly_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_project_id" uuid NOT NULL,
	"mission_id" uuid,
	"opportunity_id" uuid,
	"week_start" text NOT NULL,
	"week_id" text NOT NULL,
	"status" text DEFAULT 'planning' NOT NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cmo_posts" ADD COLUMN IF NOT EXISTS "tracked_links" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_ad_project_id_ad_projects_id_fk" FOREIGN KEY ("ad_project_id") REFERENCES "public"."ad_projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cmo_decisions" ADD CONSTRAINT "cmo_decisions_campaign_id_weekly_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."weekly_campaigns"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_ad_project_id_ad_projects_id_fk" FOREIGN KEY ("ad_project_id") REFERENCES "public"."ad_projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_campaigns" ADD CONSTRAINT "weekly_campaigns_ad_project_id_ad_projects_id_fk" FOREIGN KEY ("ad_project_id") REFERENCES "public"."ad_projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_campaigns" ADD CONSTRAINT "weekly_campaigns_mission_id_cmo_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."cmo_missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_campaigns" ADD CONSTRAINT "weekly_campaigns_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "business_profiles_project_idx" ON "business_profiles" USING btree ("ad_project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cmo_decisions_campaign_idx" ON "cmo_decisions" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_project_idx" ON "opportunities" USING btree ("ad_project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "one_campaign_per_week" ON "weekly_campaigns" USING btree ("ad_project_id","week_start") WHERE status NOT IN ('rejected', 'stopped', 'pivoted');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "weekly_campaigns_mission_idx" ON "weekly_campaigns" USING btree ("mission_id");