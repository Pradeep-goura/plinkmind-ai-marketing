import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { fillWithStock, searchStock, stockKeywords, stockSource, useStockClip } from "@/media/stock";

/** Searches Pexels. Without a query, the scene's own description is used. */
export const GET = route<{ id: string }>(async (req, { id }) => {
  rateLimit("stock-search", 60, 60000);
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id));
  if (!project?.plan) throw new ApiError(404, "Video project not found.", "NOT_FOUND");
  const p = req.nextUrl.searchParams;
  const scene = project.plan.scenes[Number(p.get("scene") ?? 0)];
  const query = p.get("q")?.trim() || stockKeywords(`${scene?.visual ?? ""} ${scene?.onScreenText ?? ""}`) || stockKeywords(project.title);
  return { query, results: await searchStock(query, project.format), source: (await stockSource())?.source ?? null };
});

const input = z.union([
  z.object({ sceneIndex: z.coerce.number().int().min(0).max(19), videoId: z.coerce.number().int().positive(), source: z.enum(["pexels", "pixabay"]).optional() }),
  z.object({ fillAll: z.literal(true) }),
]);

export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("stock-use", 20, 60000);
  const body = await parseBody(req, input);
  if ("fillAll" in body) return fillWithStock(id);
  return useStockClip(id, body.sceneIndex, body.videoId, body.source);
});
