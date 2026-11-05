import { desc } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { findFfmpeg, VIDEO_FORMATS } from "@/media/video";
import { startWorkflow } from "@/orchestrator/engine";
import { eq } from "drizzle-orm";

export const GET = route(async () => {
  const db = await getDb();
  const projects = await db.select().from(schema.videoProjects).orderBy(desc(schema.videoProjects.updatedAt)).limit(50);
  return { projects, formats: VIDEO_FORMATS, ffmpegAvailable: Boolean(await findFfmpeg()) };
});

const inputSchema = z.object({
  title: z.string().trim().min(2, "Enter a title.").max(160),
  brief: z.string().trim().min(5, "Describe the video in a sentence or two.").max(4000),
  platform: z.string().max(60).default("Instagram Reels"),
  durationSec: z.coerce.number().min(5).max(120).default(30),
  format: z.enum(["vertical", "square", "horizontal"]).default("vertical"),
  campaignId: z.string().uuid().nullish(),
});

export const POST = route(async (req) => {
  rateLimit("generate", 60, 60000);
  const input = await parseBody(req, inputSchema);
  const db = await getDb();
  const [project] = await db.insert(schema.videoProjects).values({ title: input.title, brief: input.brief, format: input.format, campaignId: input.campaignId ?? null, status: "planning" }).returning();
  try {
    const objective = `Create a ${input.durationSec}-second ${input.platform} video plan.\nBrief: ${input.brief}`;
    const wf = await startWorkflow({
      objective,
      title: input.title,
      source: "video_studio",
      campaignId: input.campaignId ?? null,
      meta: { videoProjectId: project.id },
      tasks: [{ key: "video", agent_id: "video", title: "Build the video plan", instructions: `${objective}\nScene durations must add up to about ${input.durationSec} seconds. Fill video_plan completely.`, depends_on: [], review: false }],
    });
    const [updated] = await db.update(schema.videoProjects).set({ workflowId: wf.id }).where(eq(schema.videoProjects.id, project.id)).returning();
    return updated;
  } catch (err) {
    await db.delete(schema.videoProjects).where(eq(schema.videoProjects.id, project.id));
    throw err;
  }
});
