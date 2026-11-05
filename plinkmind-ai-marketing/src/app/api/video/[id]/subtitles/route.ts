import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { notFound, route } from "@/lib/api";
import { buildSrt } from "@/media/video";
import { downloadResponse } from "@/services/export";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id));
  if (!project?.plan) throw notFound("Video plan");
  return downloadResponse(buildSrt(project.plan.scenes), "application/x-subrip; charset=utf-8", `${project.title}.srt`);
});
