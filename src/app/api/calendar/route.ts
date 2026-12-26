import { and, eq, gte, isNotNull, lt, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ApiError, route } from "@/lib/api";

export const GET = route(async (req) => {
  const month = req.nextUrl.searchParams.get("month") ?? new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError(400, "Use a month such as 2026-11.", "VALIDATION");
  const start = new Date(`${month}-01T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 7);
  const end = new Date(`${month}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(end.getUTCDate() + 7);
  const db = await getDb();
  const fields = {
    id: schema.contentItems.id,
    title: schema.contentItems.title,
    contentType: schema.contentItems.contentType,
    platform: schema.contentItems.platform,
    approvalStatus: schema.contentItems.approvalStatus,
    publicationStatus: schema.contentItems.publicationStatus,
    scheduledFor: schema.contentItems.scheduledFor,
    publishedAt: schema.contentItems.publishedAt,
    archived: schema.contentItems.archived,
  };
  const dated = await db
    .select(fields)
    .from(schema.contentItems)
    .where(
      or(
        and(isNotNull(schema.contentItems.scheduledFor), gte(schema.contentItems.scheduledFor, start), lt(schema.contentItems.scheduledFor, end)),
        and(isNotNull(schema.contentItems.publishedAt), gte(schema.contentItems.publishedAt, start), lt(schema.contentItems.publishedAt, end)),
      ),
    );
  // What the AI CMO planned and posted, each with its type and company.
  const file = (id?: string | null) => (id ? `/api/resources/${id}/file` : undefined);
  const between = (d: Date | null) => Boolean(d && d >= start && d < end);
  const missions = new Map((await db.select({ id: schema.cmoMissions.id, plan: schema.cmoMissions.plan, status: schema.cmoMissions.status }).from(schema.cmoMissions)).map((m) => [m.id, m]));
  const cmo = await db.select({ id: schema.cmoPosts.id, title: schema.cmoPosts.title, format: schema.cmoPosts.format, channels: schema.cmoPosts.channels, status: schema.cmoPosts.status, scheduledAt: schema.cmoPosts.scheduledAt, publishedAt: schema.cmoPosts.publishedAt, missionId: schema.cmoPosts.missionId, resourceId: schema.cmoPosts.resourceId }).from(schema.cmoPosts);
  const posts = cmo
    .filter((p) => !["skipped", "failed"].includes(p.status) && missions.get(p.missionId)?.status !== "stopped" && between(p.publishedAt ?? p.scheduledAt))
    .map((p) => ({ id: p.id, title: p.title, contentType: p.format, platform: p.channels.join(", "), publicationStatus: p.publishedAt ? "published" : "scheduled", scheduledFor: p.scheduledAt, publishedAt: p.publishedAt, href: `/cmo?mission=${p.missionId}`, brand: missions.get(p.missionId)?.plan?.brand?.name, picture: ["reel", "video"].includes(p.format) ? undefined : file(p.resourceId) }));
  const made = await db.select({ id: schema.ads.id, hook: schema.ads.hook, format: schema.ads.format, status: schema.ads.status, createdAt: schema.ads.createdAt, projectId: schema.ads.projectId, brand: schema.adProjects.name, resourceId: schema.ads.resourceId, creatorId: schema.ads.creatorId, creators: schema.adProjects.creators }).from(schema.ads).innerJoin(schema.adProjects, eq(schema.ads.projectId, schema.adProjects.id)).where(and(gte(schema.ads.createdAt, start), lt(schema.ads.createdAt, end)));
  // An ad has no posting date: it shows on the day it was made, until the owner launches it.
  const ads = made.filter((a) => a.status !== "rejected").map((a) => {
    // The ad's face: its picture, or the AI creator who presents it when it is a video.
    const creator = a.creators.find((c) => c.id === a.creatorId);
    const video = ["video", "creator_video"].includes(a.format);
    return { id: a.id, title: a.hook, contentType: `ad: ${a.format.replace(/_/g, " ")}`, platform: "Meta ads", publicationStatus: a.status, scheduledFor: a.createdAt, publishedAt: null, href: `/ads/${a.projectId}?tab=ads`, brand: a.brand, face: creator?.name, picture: video ? file(creator?.portraitResourceId) : file(a.resourceId) };
  });
  // Approved items with no date yet appear beside the calendar, ready to schedule.
  const unscheduled = await db
    .select(fields)
    .from(schema.contentItems)
    .where(and(eq(schema.contentItems.archived, false), eq(schema.contentItems.approvalStatus, "approved"), eq(schema.contentItems.publicationStatus, "unpublished")))
    .limit(30);
  return { dated: [...dated, ...posts, ...ads], unscheduled };
});
