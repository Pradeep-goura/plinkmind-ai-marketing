ALTER TABLE "cmo_missions" ADD COLUMN IF NOT EXISTS "ad_project_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cmo_missions" ADD CONSTRAINT "cmo_missions_ad_project_id_ad_projects_id_fk" FOREIGN KEY ("ad_project_id") REFERENCES "public"."ad_projects"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
