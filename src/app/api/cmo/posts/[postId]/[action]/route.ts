import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ApiError, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { decidePost, publish, say } from "@/cmo/engine";

export const POST = route<{ postId: string; action: string }>(async (_req, { postId, action }) => {
  if (action === "approve" || action === "skip") {
    await decidePost(postId, action === "approve");
    return { ok: true };
  }
  const db = await getDb();
  const [post] = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, postId));
  if (!post) throw new ApiError(404, "Post not found.", "NOT_FOUND");
  if (action === "mark-posted") {
    await db.update(schema.cmoPosts).set({ status: "sent_manual", publishedAt: new Date(), updatedAt: new Date() }).where(eq(schema.cmoPosts.id, postId));
    await say(post.missionId, "CMO", `You posted ${post.ref} yourself.`, { kind: "human" });
    return { ok: true };
  }
  if (action === "publish-now") {
    rateLimit("cmo-publish", 10, 60000);
    if (!post.resourceId) throw new ApiError(400, "This post is not finished yet.", "NOT_READY");
    if (["published", "sent_manual"].includes(post.status)) throw new ApiError(400, "This post has already gone out.", "LOCKED");
    const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, post.missionId));
    return publish(m, post, { forceAuto: true });
  }
  throw new ApiError(404, "Unknown action.", "NOT_FOUND");
});
