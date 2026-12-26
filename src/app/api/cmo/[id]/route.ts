import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ApiError, route } from "@/lib/api";
import { missionAds } from "@/cmo/ember";
import { moveToTrash } from "@/services/trash";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [mission] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, id));
  if (!mission) throw new ApiError(404, "Mission not found.", "NOT_FOUND");
  const [posts, requests, ads] = await Promise.all([
    db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, id)).orderBy(asc(schema.cmoPosts.ref)),
    db.select().from(schema.cmoRequests).where(eq(schema.cmoRequests.missionId, id)),
    missionAds(id),
  ]);
  return { mission, posts, requests, ads };
});

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [mission] = await db.select({ goal: schema.cmoMissions.goal }).from(schema.cmoMissions).where(eq(schema.cmoMissions.id, id));
  if (!mission) throw new ApiError(404, "Goal not found.", "NOT_FOUND");
  return { ok: true, undo: await moveToTrash({ table: "cmo_missions", id, kind: "Goal", label: mission.goal }) };
});
