import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, notFound, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { startRender } from "@/media/video";
import { VOICES } from "@/media/voice";
import { videoPlanSchema } from "@/ai/output";

async function getProject(id: string) {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id));
  if (!project) throw notFound("Video project");
  return project;
}

export const GET = route<{ id: string }>(async (_req, { id }) => getProject(id));

const patchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  format: z.enum(["vertical", "square", "horizontal"]).optional(),
  audioResourceId: z.string().uuid().nullable().optional(),
  voice: z.enum(["none", ...VOICES.map((v) => v.id)] as [string, ...string[]]).nullable().optional(),
  scenes: z
    .array(
      z.object({
        durationSec: z.coerce.number().min(1).max(30),
        voiceover: z.string().max(2000),
        onScreenText: z.string().max(200),
        visual: z.string().max(2000),
        aiPrompt: z.string().max(2000).optional(),
        stockQuery: z.string().max(80).optional(),
        imageResourceId: z.string().uuid().nullable().optional(),
        clipResourceId: z.string().uuid().nullable().optional(),
      }),
    )
    .min(1, "Keep at least one scene.")
    .max(20)
    .optional(),
});

export const PATCH = route<{ id: string }>(async (req, { id }) => {
  const body = await parseBody(req, patchSchema);
  const project = await getProject(id);
  const db = await getDb();
  const { scenes, ...fields } = body;
  if (scenes && !project.plan) throw new ApiError(400, "This project has no plan yet.", "NO_PLAN");
  const [row] = await db
    .update(schema.videoProjects)
    .set({
      ...fields,
      ...(scenes ? { plan: { ...project.plan!, scenes } } : {}),
      // A changed storyboard no longer matches the earlier render.
      ...(project.status === "rendered" && (scenes || fields.format || fields.audioResourceId !== undefined || fields.voice !== undefined) ? { status: "planned" } : {}),
      updatedAt: new Date(),
    })
    .where(eq(schema.videoProjects.id, id))
    .returning();
  return row;
});

export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("render", 10, 60000);
  const project = await getProject(id);
  if (!project.plan) throw new ApiError(400, "Generate the plan before rendering.", "NO_PLAN");
  videoPlanSchema.parse(project.plan);
  if (project.status === "rendering") throw new ApiError(409, "This video is already rendering.", "ALREADY_RUNNING");
  await startRender(id);
  return { ok: true };
});
