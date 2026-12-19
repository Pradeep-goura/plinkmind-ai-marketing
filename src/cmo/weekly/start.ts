// Starts the week's campaign: by hand, or by itself on Monday morning for the companies the owner chose.
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { defaultSite } from "@/ads/brand";
import { createProject, startJob, waitForAdJob } from "@/ads/projects";
import { sayFor } from "@/ads/log";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { getCmoConfig, getSetting, setSetting } from "@/lib/settings";
import { brandProject, TEAM } from "../agents";
import { say } from "../engine";
import { findOpportunities } from "./opportunities";
import { buildProfile } from "./profile";
import { weekFor } from "./week";

const AUTO = "cmo.weekly.auto";
export const autoBrands = () => getSetting<string[]>(AUTO, []);

export async function setAuto(adProjectId: string, on: boolean) {
  const now = (await autoBrands()).filter((id) => id !== adProjectId);
  await setSetting(AUTO, on ? [...now, adProjectId] : now);
}

/** The company the week is for. With none chosen it is the owner's own, whose website is added if nobody did. */
async function companyFor(adProjectId: string | null) {
  const db = await getDb();
  if (adProjectId) {
    const [p] = await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, adProjectId));
    if (!p) throw new ApiError(404, "Company not found.", "NOT_FOUND");
    return p;
  }
  const own = await brandProject(null);
  if (own) return own;
  const site = defaultSite();
  if (!site) throw new ApiError(400, "Add your website under Brands and ads first.", "NO_BRAND");
  return createProject(site, []);
}

export async function startWeek(adProjectId: string | null, opts: { opportunityId?: string | null; now?: Date } = {}) {
  const cfg = await getCmoConfig();
  if (!cfg.enabled) throw new ApiError(400, "The AI CMO is turned off in Settings.", "CMO_OFF");
  const db = await getDb();
  const project = await companyFor(adProjectId);
  if (opts.opportunityId) {
    const [idea] = await db.select().from(schema.opportunities).where(eq(schema.opportunities.id, opts.opportunityId));
    if (!idea || idea.adProjectId !== project.id || idea.status !== "open") throw new ApiError(400, "That idea can no longer be used. Pick another one.", "VALIDATION");
  }
  const week = weekFor(opts.now ?? new Date(), cfg.utcOffsetMinutes);
  // Both rows are saved together, so the scheduler never sees the goal without its campaign.
  const made = await db.transaction(async (tx) => {
    const [mission] = await tx.insert(schema.cmoMissions).values({ goal: `${week.weekId}: weekly campaign for ${project.brand?.name ?? project.name}`, adProjectId: project.id, source: "app", status: "planning" }).returning();
    // The unique index decides, so two clicks at the same moment still give one campaign.
    const [campaign] = await tx.insert(schema.weeklyCampaigns).values({ ...week, adProjectId: project.id, missionId: mission.id, opportunityId: opts.opportunityId ?? null }).onConflictDoNothing().returning();
    if (!campaign) throw new ApiError(409, `${project.brand?.name ?? project.name} already has a campaign for ${week.weekId}. Only one runs per week.`, "WEEK_TAKEN");
    return { campaign, missionId: mission.id };
  });
  await say(made.missionId, TEAM.cmo, `Weekly campaign ${week.weekId}. I'll check the business, pick the idea that can earn soonest, and bring you one plan to approve.`, { kind: "human" });
  await logActivity({ action: "Weekly campaign started", detail: `${project.brand?.name ?? project.name}, ${week.weekId}`, actor: "cmo" });
  return made;
}

/** Monday from 9:00 to Thursday: starts the week for each chosen company that has no campaign yet, in any state. */
export async function startDueWeeks(now = new Date()) {
  const ids = await autoBrands();
  if (!ids.length) return [];
  const { utcOffsetMinutes } = await getCmoConfig();
  const local = new Date(now.getTime() + utcOffsetMinutes * 60000);
  const weekday = (local.getUTCDay() + 6) % 7;
  if (weekday > 3 || (weekday === 0 && local.getUTCHours() < 9)) return [];
  const { weekStart } = weekFor(now, utcOffsetMinutes);
  const db = await getDb();
  const started: string[] = [];
  for (const id of ids) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.weeklyCampaigns).where(and(eq(schema.weeklyCampaigns.adProjectId, id), eq(schema.weeklyCampaigns.weekStart, weekStart)));
    if (n) continue;
    try {
      started.push((await startWeek(id, { now })).campaign.id);
    } catch (err) {
      // A company that was deleted is dropped from the list. Anything else is tried again at the next tick.
      if (err instanceof ApiError && err.status === 404) await setAuto(id, false);
    }
  }
  return started;
}

/** Reads the website again and finds fresh ideas, without starting a campaign. Runs in the background. */
export async function analyseBusiness(adProjectId: string | null) {
  const project = await companyFor(adProjectId);
  const db = await getDb();
  const fresh = async () => (await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, project.id)))[0];
  if (!project.brand) {
    if (!waitForAdJob(project.id)) throw new ApiError(400, "Scan the company's website first, under Brands and ads.", "NO_BRAND");
    await waitForAdJob(project.id);
  }
  const p = await fresh();
  if (!p?.brand) throw new ApiError(400, "The company's website could not be read. Check that it opens.", "NO_BRAND");
  const brand = p.brand;
  startJob(p.id, "researching", async () => {
    const tell = sayFor(p.id);
    const profile = await buildProfile(p.id, brand, p.url, (t) => tell(t));
    await findOpportunities(p.id, brand, p.research, profile, (t) => tell(t));
  });
  return { projectId: p.id };
}
