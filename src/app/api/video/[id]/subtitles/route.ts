import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { notFound, route } from "@/lib/api";
import { captionsToSrt } from "@/media/captions";
import { buildSrt } from "@/media/video";
import { downloadResponse } from "@/services/export";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id));
  if (!project?.plan) throw notFound("Video plan");
  return downloadResponse(project.status === "rendered" && project.captions?.length ? captionsToSrt(project.captions) : buildSrt(project.plan.scenes), "application/x-subrip; charset=utf-8", `${project.title}.srt`);
});
