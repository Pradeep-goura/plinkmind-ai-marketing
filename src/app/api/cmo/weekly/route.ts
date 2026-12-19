import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getCmoConfig } from "@/lib/settings";
import { hostOf, isOwnBrand } from "@/ads/brand";
import { drive } from "@/cmo/engine";
import { openOpportunities } from "@/cmo/weekly/opportunities";
import { latestProfile } from "@/cmo/weekly/profile";
import { autoBrands, startWeek } from "@/cmo/weekly/start";
import { weekFor } from "@/cmo/weekly/week";

export const GET = route(async (req) => {
  const db = await getDb();
  const wanted = req.nextUrl.searchParams.get("brand");
  const all = await db.select().from(schema.adProjects).orderBy(desc(schema.adProjects.createdAt));
  const project = all.find((p) => p.id === wanted) ?? all.find(isOwnBrand) ?? all[0] ?? null;
  const brands = all.map((b) => ({ id: b.id, name: b.brand?.name ?? b.name, site: hostOf(b.url), own: isOwnBrand(b) }));
  const week = weekFor(new Date(), (await getCmoConfig()).utcOffsetMinutes);
  if (!project) return { brands, week, project: null, profile: null, opportunities: [], campaigns: [], auto: false };
  const [profile, opportunities, campaigns, auto] = await Promise.all([
    latestProfile(project.id),
    openOpportunities(project.id),
    db
      .select({ id: schema.weeklyCampaigns.id, weekId: schema.weeklyCampaigns.weekId, weekStart: schema.weeklyCampaigns.weekStart, status: schema.weeklyCampaigns.status, missionStatus: schema.cmoMissions.status, goal: schema.cmoMissions.goal })
      .from(schema.weeklyCampaigns)
      .innerJoin(schema.cmoMissions, eq(schema.cmoMissions.id, schema.weeklyCampaigns.missionId))
      .where(eq(schema.weeklyCampaigns.adProjectId, project.id))
      .orderBy(desc(schema.weeklyCampaigns.createdAt))
      .limit(20),
    autoBrands(),
  ]);
  return { brands, week, project: { id: project.id, name: project.brand?.name ?? project.name, status: project.status, error: project.error, ready: Boolean(project.brand), lastLog: project.log.at(-1)?.text ?? null }, profile, opportunities, campaigns, auto: auto.includes(project.id) };
});

export const POST = route(async (req) => {
  rateLimit("cmo-weekly", 10, 60000);
  const { adProjectId, opportunityId } = await parseBody(req, z.object({ adProjectId: z.string().uuid().nullish(), opportunityId: z.string().uuid().nullish() }));
  const { campaign, missionId } = await startWeek(adProjectId ?? null, { opportunityId });
  void drive(missionId).catch(() => {});
  return campaign;
});
