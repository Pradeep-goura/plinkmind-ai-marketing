-- CMO reels that were rendered again in the studio kept showing the first file. Published posts keep the file that went out.
UPDATE "cmo_posts" SET "resource_id" = v."output_resource_id" FROM "video_projects" v, "resources" r
WHERE v."id" = "cmo_posts"."video_project_id" AND r."id" = v."output_resource_id" AND "cmo_posts"."status" <> 'published' AND "cmo_posts"."resource_id" IS DISTINCT FROM v."output_resource_id";
