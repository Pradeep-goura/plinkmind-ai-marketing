import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { inBuffer } from "@/buffer/queue";
import { ApiError, parseBody, route } from "@/lib/api";

const input = z.object({
  caption: z.string().trim().max(2200).optional(),
  linkedinText: z.string().trim().max(3000).optional(),
  hashtags: z.array(z.string().trim().max(60)).max(30).optional(),
  scheduledAt: z.coerce.date().refine((d) => d.getTime() > Date.now(), "Choose a time in the future.").refine((d) => d.getTime() < Date.now() + 60 * 86400000, "Choose a time in the next 60 days.").optional(),
});

export const PATCH = route<{ postId: string }>(async (req, { postId }) => {
  const body = await parseBody(req, input);
  const db = await getDb();
  const [post] = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, postId));
  if (!post) throw new ApiError(404, "Post not found.", "NOT_FOUND");
  if (["published", "sent_manual"].includes(post.status)) throw new ApiError(400, "This post has already gone out.", "LOCKED");
  if (inBuffer(post)) throw new ApiError(400, "This post is in Buffer. Take it back before you change it.", "LOCKED");
  const [row] = await db.update(schema.cmoPosts).set({ ...body, ...(body.hashtags ? { hashtags: body.hashtags.map((h) => h.replace(/^#+/, "")) } : {}), ...(post.status === "scheduled" && post.approvedAt ? { status: "awaiting_approval", approvedAt: null } : {}), updatedAt: new Date() }).where(eq(schema.cmoPosts.id, postId)).returning();
  return row;
});
