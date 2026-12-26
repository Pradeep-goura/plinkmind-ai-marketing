import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { CTA_TYPES } from "@/ads/meta";
import { moveToTrash } from "@/services/trash";

const input = z.object({
  status: z.enum(["draft", "approved", "rejected"]).optional(),
  hook: z.string().trim().min(1).max(120).optional(),
  headline: z.string().trim().max(60).optional(),
  primaryText: z.string().trim().max(600).optional(),
  cta: z.enum(CTA_TYPES).optional(),
  visual: z.record(z.string(), z.string().max(600)).optional(),
});

export const PATCH = route<{ adId: string }>(async (req, { adId }) => {
  const body = await parseBody(req, input);
  const db = await getDb();
  const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.id, adId));
  if (!ad) throw new ApiError(404, "Ad not found.", "NOT_FOUND");
  if (["launching", "launched", "paused"].includes(ad.status) && Object.keys(body).length) {
    throw new ApiError(400, "This ad is already in Meta. Make a variation to change it.", "LOCKED");
  }
  if (body.status === "approved" && !ad.resourceId) {
    throw new ApiError(400, ad.format === "video" ? "Render the video first. Open it in Video and Reels Studio." : "This ad has no image yet. Redraw it first.", "NOT_READY");
  }
  const [row] = await db.update(schema.ads).set({ ...body, updatedAt: new Date() }).where(eq(schema.ads.id, adId)).returning();
  return row;
});

export const DELETE = route<{ adId: string }>(async (_req, { adId }) => {
  const db = await getDb();
  const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.id, adId));
  if (!ad) throw new ApiError(404, "Ad not found.", "NOT_FOUND");
  if (ad.metaAdId) throw new ApiError(400, "This ad is in Meta. Pause it instead, so its results stay.", "LOCKED");
  return { ok: true, undo: await moveToTrash({ table: "ads", id: adId, kind: "Ad", label: ad.hook }) };
});
