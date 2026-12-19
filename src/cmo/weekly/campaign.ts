// The weekly campaign around a CMO goal: which idea it uses, what the Strategist is told, and the owner's decisions.
// The engine calls these functions. Nothing is made before the owner approves the plan (Gate 1).
import { desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CmoPlan } from "@/db/schema";
import { hostOf } from "@/ads/brand";
import { ApiError } from "@/lib/api";
import { getCmoConfig } from "@/lib/settings";
import { ensureOpportunities, type Opportunity } from "./opportunities";
import { ensureProfile, type Tell } from "./profile";
import { campaignSlug, landingPage, trackedLinks } from "./utm";
import { DAY_NAMES, firstOpenDay, fitDays, weekBegins } from "./week";
import { writeWeekFile } from "./files";

export type Campaign = typeof schema.weeklyCampaigns.$inferSelect;

/** The weekly campaign a goal belongs to, or null for an ordinary goal. */
export async function campaignOf(missionId: string): Promise<Campaign | null> {
  const db = await getDb();
  const [row] = await db.select().from(schema.weeklyCampaigns).where(eq(schema.weeklyCampaigns.missionId, missionId));
  return row ?? null;
}

export async function setCampaign(id: string, fields: Partial<Campaign>) {
  const db = await getDb();
  await db.update(schema.weeklyCampaigns).set({ ...fields, updatedAt: new Date() }).where(eq(schema.weeklyCampaigns.id, id));
}

export async function setOpportunity(id: string | null, status: string) {
  if (!id) return;
  const db = await getDb();
  await db.update(schema.opportunities).set({ status }).where(eq(schema.opportunities.id, id));
}

export async function decide(campaignId: string, kind: typeof schema.cmoDecisions.$inferInsert.kind, note = "") {
  const db = await getDb();
  await db.insert(schema.cmoDecisions).values({ campaignId, kind, note: note.slice(0, 1000) });
}

/** What the owner said about this company's earlier weeks. */
async function pastDecisions(adProjectId: string) {
  const db = await getDb();
  const weeks = await db.select({ id: schema.weeklyCampaigns.id, weekId: schema.weeklyCampaigns.weekId }).from(schema.weeklyCampaigns).where(eq(schema.weeklyCampaigns.adProjectId, adProjectId));
  if (!weeks.length) return [];
  const rows = await db.select().from(schema.cmoDecisions).where(inArray(schema.cmoDecisions.campaignId, weeks.map((w) => w.id))).orderBy(desc(schema.cmoDecisions.createdAt)).limit(15);
  return rows.filter((r) => r.note).map((r) => `${weeks.find((w) => w.id === r.campaignId)?.weekId}, ${r.kind}: ${r.note}`);
}

export type WeeklyBrief = { context: string; days: number[]; pages: string[]; idea: Opportunity };

/** Everything the Strategist needs for the week: the profile, the chosen idea and the days that are left. */
export async function prepareWeek(week: Campaign, now: Date, tell: Tell): Promise<WeeklyBrief> {
  const db = await getDb();
  const [project] = await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, week.adProjectId));
  if (!project?.brand) throw new Error(`I could not read ${hostOf(project?.url ?? "") || "the website"}, so I do not know this company yet. Check that the website opens, then select Resume.`);
  const { utcOffsetMinutes } = await getCmoConfig();
  const first = firstOpenDay(week.weekStart, now, utcOffsetMinutes);
  if (first > 6) throw new Error("This week is over. Stop this campaign and start a new one.");
  const profile = await ensureProfile(project.id, project.brand, project.url, tell);
  const ideas = week.opportunityId ? [] : await ensureOpportunities(project.id, project.brand, project.research, profile, tell);
  const [chosen] = week.opportunityId ? await db.select().from(schema.opportunities).where(eq(schema.opportunities.id, week.opportunityId)) : ideas;
  if (!chosen) throw new Error("No idea could be found for this week. Select Resume to try again.");
  if (!week.opportunityId) await setCampaign(week.id, { opportunityId: chosen.id });
  await writeWeekFile(week.weekId, hostOf(project.url), "business_profile.json", { company: project.brand.name, website: project.brand.url, version: profile.version, madeAt: profile.createdAt, ...profile.profile, seo: profile.seo, contactOptions: profile.funnel, funnelGaps: profile.funnelGaps, notes: profile.notes });

  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => d >= first);
  const pages = profile.seo.pages.filter((p) => !p.noindex).map((p) => p.url);
  const said = await pastDecisions(project.id);
  const p = profile.profile;
  return {
    days,
    pages,
    idea: chosen,
    context: `This is the company's one campaign for the week. Every post serves this idea and nothing else:
Idea: ${chosen.title}
What we do: ${chosen.summary}
Offer (the owner approves it together with this plan): ${chosen.offer || "none"}
For: ${chosen.audience}
Evidence: ${chosen.evidence.map((e) => `${e.title}: ${e.detail}`).join(" | ").slice(0, 1800) || "none, so make the campaign a small test"}

Business profile: ${JSON.stringify({ valueProposition: p.valueProposition, positioning: p.positioning, products: p.products, pricing: p.pricing, icps: p.icps, voice: p.voice })}
Where the website loses people: ${profile.funnelGaps.map((g) => `${g.gap} (${g.fix})`).join("; ") || "nothing found"}
${said.length ? `What the owner said about earlier plans:\n${said.map((s) => `- ${s}`).join("\n")}` : ""}

Rules for this week:
- Only these days can be used: ${days.map((d) => `${d} (${DAY_NAMES[d]})`).join(", ")}. Spread 5 to 7 posts over them, and mix at least three formats when the channels allow it.
- Early posts open the problem, the middle ones prove and teach, the last ones ask for the action.
- Each post has its own "hook" (the exact first line), "angle", "cta" (one action) and "landingUrl", chosen from: ${pages.join(", ")}.
- If the offer has a limit, state it plainly. Never invent one.`,
  };
}

/** Works out the tracked links and writes the week's brief to weekly_campaign.json. */
async function saveBrief(week: Campaign, plan: CmoPlan, idea: Opportunity, status: string) {
  const campaign = campaignSlug(week.weekId, idea.title);
  const db = await getDb();
  const [project] = await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, week.adProjectId));
  const site = project.brand?.url ?? project.url;
  const links = new Map(plan.posts.map((p) => [p.ref, trackedLinks(landingPage(p.landingUrl, site), { channels: p.channels, campaign, ref: p.ref, format: p.format })]));
  await writeWeekFile(week.weekId, hostOf(site), "weekly_campaign.json", {
    week: week.weekId, weekStart: week.weekStart, company: project.brand?.name, status, utmCampaign: campaign,
    idea: { title: idea.title, kind: idea.kind, offer: idea.offer, score: idea.score, impact: idea.impact, confidence: idea.confidence, ease: idea.ease, daysToRevenue: idea.daysToRevenue, evidence: idea.evidence },
    summary: plan.summary, objective: plan.objective, kpis: plan.kpis, strategy: plan.strategy,
    calendar: plan.posts.map((p) => ({ ...p, dayName: DAY_NAMES[p.day], trackedLinks: links.get(p.ref) })),
    ads: plan.ads,
  });
  return links;
}

/** Saves the week's brief once the Strategist is done, and returns each post's tracked links. */
export const finishWeekPlan = (week: Campaign, plan: CmoPlan, brief: WeeklyBrief) => saveBrief(week, plan, brief.idea, "awaiting_approval");

/** Gate 1: the owner said yes. Returns when the calendar starts, and the posts moved off any day that has passed. */
export async function approveWeek(week: Campaign, plan: CmoPlan, now: Date) {
  const db = await getDb();
  const { utcOffsetMinutes } = await getCmoConfig();
  const first = firstOpenDay(week.weekStart, now, utcOffsetMinutes);
  if (first > 6) throw new ApiError(400, "This week is over. Reject this plan and start this week's campaign.", "WEEK_OVER");
  await setCampaign(week.id, { status: "approved", approvedAt: now });
  await setOpportunity(week.opportunityId, "used");
  await decide(week.id, "approve");
  const approved = { ...plan, posts: fitDays(plan.posts, first) };
  const [idea] = week.opportunityId ? await db.select().from(schema.opportunities).where(eq(schema.opportunities.id, week.opportunityId)) : [];
  if (idea) await saveBrief(week, approved, idea, "approved");
  return { startsAt: weekBegins(week.weekStart, utcOffsetMinutes), plan: approved };
}
