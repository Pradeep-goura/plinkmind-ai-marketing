import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { rerenderAd } from "@/ads/generate";
import { startVariations } from "@/ads/projects";

export const POST = route<{ adId: string; action: string }>(async (req, { adId, action }) => {
  const { useAiImages, count } = await parseBody(req, z.object({ useAiImages: z.boolean().default(false), count: z.coerce.number().int().min(1).max(6).default(4) }));
  if (action === "rerender") {
    rateLimit("ads-rerender", 30, 60000);
    return rerenderAd(adId, useAiImages);
  }
  if (action === "variations") {
    rateLimit("ads-generate", 6, 60000);
    const db = await getDb();
    const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.id, adId));
    if (!ad) throw new ApiError(404, "Ad not found.", "NOT_FOUND");
    startVariations(ad.projectId, adId, count, useAiImages);
    return { ok: true };
  }
  throw new ApiError(404, "Unknown action.", "NOT_FOUND");
});
