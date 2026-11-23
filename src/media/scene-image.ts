// Draws a picture for one scene with the AI image provider. The renderer then gives it movement.
// AI images are far more reliable than AI video, and usually much cheaper.
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ApiError } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { generateAiImage } from "@/media/images";
import { VIDEO_FORMATS } from "@/media/video";
import { createFileResource } from "@/services/resources";

/** Draws a picture for one scene and puts it in that scene. */
export async function generateSceneImage(id: string, sceneIndex: number, prompt: string) {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id));
  if (!project?.plan) throw new ApiError(404, "Video project not found.", "NOT_FOUND");
  if (!project.plan.scenes[sceneIndex]) throw new ApiError(400, "That scene does not exist. Save the storyboard, then try again.", "NO_SCENE");
  const { width, height } = VIDEO_FORMATS[project.format] ?? VIDEO_FORMATS.vertical;
  const image = await generateAiImage(`${prompt}. Photorealistic, natural light. No text, no captions, no logos, no watermarks.`, width, height);
  const resource = await createFileResource({
    title: `${project.title}, scene ${sceneIndex + 1} (AI image)`,
    description: `AI image for a video scene. Prompt: ${prompt.slice(0, 600)}`,
    category: "content",
    trustLevel: "ai_draft",
    fileName: `scene.${image.extension}`,
    data: image.data,
    campaignId: project.campaignId ?? null,
    createdBy: "video",
  });
  // The scene shows the new picture. A clip, if it had one, is removed so the picture is what plays.
  const [fresh] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id));
  const plan = fresh?.plan ?? project.plan;
  const scenes = plan.scenes.map((s, i) => (i === sceneIndex ? { ...s, imageResourceId: resource.id, clipResourceId: null } : s));
  await db.update(schema.videoProjects).set({ plan: { ...plan, scenes }, ...(project.status === "rendered" ? { status: "planned" } : {}), updatedAt: new Date() }).where(eq(schema.videoProjects.id, id));
  await logActivity({ action: "Scene image generated", detail: `${project.title}, scene ${sceneIndex + 1}`, actor: "user" });
  return { resourceId: resource.id };
}
