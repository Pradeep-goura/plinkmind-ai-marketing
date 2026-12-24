// Finishes video ads without anyone clicking: footage for every scene, then a rendered MP4 attached to the ad.
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getCmoConfig } from "@/lib/settings";
import { makeFootage } from "@/media/auto-footage";
import { requirePicture } from "@/media/pictures";
import { isOwnBrand } from "./brand";
import { createFileResource } from "@/services/resources";
import { startRender, waitForRender } from "@/media/video";
import { quiet, type Say } from "./log";
import { pictureLook } from "@/instagram/guide";

export const VIDEO_AD_FORMATS = ["video", "creator_video"];

/** A scene that got no footage shows a moving picture instead of a plain colour. */
async function addStills(videoProjectId: string, xr: boolean, look?: string) {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, videoProjectId));
  if (!project?.plan) return;
  const scenes = [...project.plan.scenes];
  for (const [i, s] of scenes.entries()) {
    if (s.clipResourceId || s.imageResourceId) continue;
    // Every scene gets a picture; a plain colour is never used in place of one.
    const pic = await requirePicture({ prompt: s.aiPrompt || s.visual, width: 1080, height: 1920, stockQuery: s.stockQuery, index: i, xr, look });
    const file = await createFileResource({ title: `Ad scene: ${project.title} ${i + 1}`.slice(0, 200), description: `Scene picture from ${pic.source}.`, category: "content", trustLevel: "ai_draft", fileName: "scene.png", data: pic.data, createdBy: "ads" });
    scenes[i] = { ...s, imageResourceId: file.id };
  }
  await db.update(schema.videoProjects).set({ plan: { ...project.plan, scenes }, updatedAt: new Date() }).where(eq(schema.videoProjects.id, videoProjectId));
}

/** Makes the footage for one video ad and renders it. A failure is kept on the ad, so it is shown and not retried forever. */
export async function finishVideoAd(adId: string, say: Say = quiet): Promise<boolean> {
  const db = await getDb();
  const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.id, adId));
  if (!ad?.videoProjectId || ad.resourceId) return Boolean(ad?.resourceId);
  try {
    await say(`Filming "${ad.hook}"`);
    if ((await getCmoConfig()).autoFootage) {
      // Stock video shows other people, so it never stands in for an AI creator.
      const f = await makeFootage(ad.videoProjectId, { say: async (t) => say(t), stock: ad.format !== "creator_video" });
      if (f.notes.length) await say(f.notes.join(" "));
    }
    if (ad.format === "video") {
      const [p] = await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, ad.projectId));
      await addStills(ad.videoProjectId, isOwnBrand(p), pictureLook(p));
    }
    await startRender(ad.videoProjectId);
    await waitForRender(ad.videoProjectId);
    const [video] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, ad.videoProjectId));
    if (!video?.outputResourceId) throw new Error(video?.error ?? "The video could not be rendered.");
    await db.update(schema.ads).set({ resourceId: video.outputResourceId, error: null, updatedAt: new Date() }).where(eq(schema.ads.id, ad.id));
    await say(`Video ad rendered: "${ad.hook}"`);
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : "The video could not be made.";
    await db.update(schema.ads).set({ error: message.slice(0, 300), updatedAt: new Date() }).where(eq(schema.ads.id, ad.id));
    await say(`Could not finish "${ad.hook}": ${message}`);
    return false;
  }
}

/** Finishes every video ad in the list that has no file yet, one at a time. */
export async function finishVideoAds(adIds: string[], say: Say = quiet) {
  if (!adIds.length) return;
  const db = await getDb();
  const rows = await db.select({ id: schema.ads.id }).from(schema.ads).where(and(inArray(schema.ads.id, adIds), inArray(schema.ads.format, VIDEO_AD_FORMATS), isNull(schema.ads.resourceId)));
  for (const r of rows) await finishVideoAd(r.id, say);
}
