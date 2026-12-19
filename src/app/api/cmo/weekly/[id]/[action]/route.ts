import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, notFound, parseBody, route } from "@/lib/api";
import { approvePlan, changeIdea, changePlan, decidePost, drive, rejectWeek } from "@/cmo/engine";

export const POST = route<{ id: string; action: string }>(async (req, { id, action }) => {
  const db = await getDb();
  const [campaign] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select().from(schema.weeklyCampaigns).where(eq(schema.weeklyCampaigns.id, id)) : [];
  const missionId = campaign?.missionId;
  if (!missionId) throw notFound("Campaign");
  if (action === "approve") await approvePlan(missionId);
  else if (action === "change") await changePlan(missionId, (await parseBody(req, z.object({ feedback: z.string().trim().min(3, "Say what should change.").max(1000) }))).feedback);
  else if (action === "use-idea") await changeIdea(missionId, (await parseBody(req, z.object({ opportunityId: z.string().uuid() }))).opportunityId);
  else if (action === "reject") await rejectWeek(missionId, (await parseBody(req, z.object({ reason: z.string().trim().max(1000).default("") }))).reason);
  else if (action === "approve-posts") {
    const waiting = await db.select().from(schema.cmoPosts).where(and(eq(schema.cmoPosts.missionId, missionId), eq(schema.cmoPosts.status, "awaiting_approval")));
    const blocked: string[] = [];
    for (const p of waiting) {
      try {
        await decidePost(p.id, true);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        blocked.push(err.message);
      }
    }
    return { approved: waiting.length - blocked.length, blocked };
  } else throw new ApiError(404, "Unknown action.", "NOT_FOUND");
  void drive(missionId).catch(() => {});
  return { ok: true };
});
