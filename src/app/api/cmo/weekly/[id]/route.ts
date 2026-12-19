import { asc, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { hostOf, isOwnBrand } from "@/ads/brand";
import { notFound, route } from "@/lib/api";
import { reviewFacts } from "@/cmo/engine";
import { reviewPost } from "@/cmo/review";
import { canvaStatus } from "@/canva/client";
import { missionAds } from "@/cmo/ember";
import { openOpportunities } from "@/cmo/weekly/opportunities";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [campaign] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select().from(schema.weeklyCampaigns).where(eq(schema.weeklyCampaigns.id, id)) : [];
  if (!campaign?.missionId) throw notFound("Campaign");
  const [[mission], [project], posts, ads, ideas, decisions] = await Promise.all([
    db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, campaign.missionId)),
    db.select().from(schema.adProjects).where(eq(schema.adProjects.id, campaign.adProjectId)),
    db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, campaign.missionId)).orderBy(asc(schema.cmoPosts.ref)),
    missionAds(campaign.missionId),
    openOpportunities(campaign.adProjectId),
    db.select().from(schema.cmoDecisions).where(eq(schema.cmoDecisions.campaignId, id)).orderBy(desc(schema.cmoDecisions.createdAt)),
  ]);
  const [idea] = campaign.opportunityId ? await db.select().from(schema.opportunities).where(eq(schema.opportunities.id, campaign.opportunityId)) : [];
  const facts = await reviewFacts(mission);
  const open = ["awaiting_approval", "scheduled", "in_buffer"];
  const checked = await Promise.all(posts.map(async (p) => ({ ...p, review: open.includes(p.status) ? await reviewPost(p, facts) : null })));
  return { campaign, mission, company: { id: project.id, name: project.brand?.name ?? project.name, site: hostOf(project.url), own: isOwnBrand(project) }, posts: checked, canva: (await canvaStatus()).connected, usesBuffer: Object.keys(facts.choices).length > 0, adCount: ads.length, idea: idea ?? null, otherIdeas: ideas.filter((o) => o.id !== campaign.opportunityId), decisions };
});
