-- The Leads and Outreach tables are no longer used. They are left in place on purpose, so no saved rows are lost.
ALTER TABLE "ads" ADD COLUMN IF NOT EXISTS "mission_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ads" ADD CONSTRAINT "ads_mission_id_cmo_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."cmo_missions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ads_mission_idx" ON "ads" USING btree ("mission_id");
