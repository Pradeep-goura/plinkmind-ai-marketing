// Where the CMO and Ember, the ads agent, work as one team. Ember learns the brand and the market before the
// Strategist plans, and makes the ads the plan asks for, in the same goal and the same team room.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CmoPlan } from "@/db/schema";
import { generateAds } from "@/ads/generate";
import { createProject, startJob, startScan, waitForAdJob } from "@/ads/projects";
import { defaultSite, hostOf, isOwnBrand } from "@/ads/brand";
import { finishVideoAd, VIDEO_AD_FORMATS } from "@/ads/video-ads";
import { startAnalysis } from "@/market/analyse";
import { brandProject } from "./agents";

type Tell = (text: string, kind?: "done" | "error") => Promise<unknown>;
type Mission = typeof schema.cmoMissions.$inferSelect;

const RESEARCH_DAYS = 30;
/** A website named in the goal, such as "promote plinkmind.tech". Files and email addresses are not websites. */
export function siteInGoal(goal: string) {
  const m = /(?:^|[\s("'])((?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|in|co|io|ai|app|dev|org|net|tech|world|shop|store|site|online|xyz|studio|agency)(?:\/[^\s)"']*)?)(?=$|[\s)"',.!?])/i.exec(goal);
  return m ? m[1] : null;
}

class UnreadableSite extends Error {}
const unreadable = (url: string) => `I could not read ${hostOf(url) || url}, so I do not know this company yet. Check the link and that the website opens, then select Resume.`;

async function project(id: string) {
  const db = await getDb();
  return (await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, id)))[0];
}

/**
 * Which company a goal is for: the brand the owner picked, then a website named in the goal, then a brand named in
 * it, then the brand added last. A website nobody scanned yet gives no project, so it is scanned next.
 */
export async function chooseBrand(m: Pick<Mission, "goal" | "adProjectId">) {
  const db = await getDb();
  const all = await db.select().from(schema.adProjects).orderBy(desc(schema.adProjects.createdAt));
  const picked = all.find((p) => p.id === m.adProjectId);
  if (picked) return { project: picked, named: null };
  const named = siteInGoal(m.goal);
  if (named) return { project: all.find((p) => hostOf(p.url) === hostOf(named)) ?? null, named };
  const words = ` ${m.goal.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const byName = all.find((p) => {
    const name = (p.brand?.name ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return name.length > 2 && words.includes(` ${name} `);
  });
  // A brand added a moment ago may still be scanning. It counts too. One whose scan failed does not.
  return { project: byName ?? all.find((p) => p.brand || waitForAdJob(p.id)) ?? null, named: null };
}

/**
 * Makes sure the team knows the brand and the market before planning: scans the website once, and refreshes
 * the research every month. Trouble with the owner's own website never stops the goal, because the company files
 * cover it. Another company's website has to be read, or the work would be about the wrong company.
 */
export async function prepareBrand(m: Pick<Mission, "goal" | "adProjectId">, tell: Tell): Promise<string | null> {
  const db = await getDb();
  const choice = await chooseBrand(m);
  let current = choice.project;
  const named = choice.named;
  if (current) {
    await waitForAdJob(current.id);
    current = (await project(current.id)) ?? current;
    if (!current.brand) {
      await tell(`Reading ${hostOf(current.url)} to learn the brand.`);
      startScan(current.id, current.url);
      await waitForAdJob(current.id);
      current = (await project(current.id)) ?? current;
      if (!current.brand && !isOwnBrand(current)) throw new UnreadableSite(unreadable(current.url));
    }
    await tell(`This goal is for ${current.brand?.name ?? current.name} (${hostOf(current.url)}).`);
  }
  try {
    if (!current) {
      const site = named ?? defaultSite();
      if (!site) return null;
      await tell(`Reading ${hostOf(site) || site} to learn the brand.`);
      const created = await createProject(site, []);
      await waitForAdJob(created.id);
      current = (await project(created.id)) ?? null;
      if (!current?.brand) {
        const other = !isOwnBrand(created) && Boolean(named);
        if (!other) await tell(`I could not read the website (${current?.error ?? "no answer"}). We'll work from the company files.`, "error");
        // An empty workspace would only be in the way.
        await db.delete(schema.adProjects).where(eq(schema.adProjects.id, created.id));
        if (other) throw new UnreadableSite(unreadable(site));
        return null;
      }
      await tell(`Brand profile ready: ${current.brand.name}. ${current.brand.oneLiner}`, "done");
    }
    if (!current.brand) return current.id;
    const age = current.research?.at ? (Date.now() - new Date(current.research.at).getTime()) / 86400000 : Infinity;
    // Research from before the market comparison existed counts as old. One whose comparison failed is tried again
    // after a day, not for every goal, because it uses many AI requests.
    const full = current.research?.full;
    if (age > RESEARCH_DAYS || full === undefined || (!full && age > 1)) {
      await tell("Studying the market, competitors, the website and the gaps we can own.");
      await startAnalysis(current.id);
      await waitForAdJob(current.id);
      const after = await project(current.id);
      if (after?.research?.at && after.research.at !== current.research?.at) {
        await tell(`Research done: ${after.research.personas.length} audiences, ${after.research.angles.length} angles, ${after.research.gaps.length} gaps competitors leave open.${after.research.marketing?.fixFirst ? ` Fix first: ${after.research.marketing.fixFirst}` : ""}`, "done");
      } else {
        await tell(`The research did not finish (${after?.error ?? "no answer"}). We'll plan with what we know.`, "error");
      }
    }
    return current.id;
  } catch (err) {
    if (err instanceof UnreadableSite) throw err;
    await tell(`I could not finish the brand research (${err instanceof Error ? err.message : "unknown error"}). We'll plan with what we know.`, "error");
    return current?.id ?? null;
  }
}

export async function missionAds(missionId: string) {
  const db = await getDb();
  return db.select().from(schema.ads).where(eq(schema.ads.missionId, missionId)).orderBy(asc(schema.ads.createdAt));
}

/** Writes and draws every ad in the plan in one go. Video ads get a storyboard here and are filmed one step at a time. */
export async function writeMissionAds(m: Mission, plan: CmoPlan) {
  const wanted = plan.ads ?? [];
  const p = await brandProject(plan.adProjectId);
  if (!p?.brand) throw new Error("Ember needs a brand profile to make ads. Add the website under Brands and ads.");
  // One job runs per brand at a time, so anything started by hand finishes first.
  await waitForAdJob(p.id);
  let failure: unknown = null;
  let made = 0;
  startJob(p.id, "generating", async () => {
    try {
      const ads = await generateAds(p.id, {
        count: wanted.length,
        formats: [...new Set(wanted.map((a) => a.format))],
        useAiImages: false,
        missionId: m.id,
        note: `These ads belong to a campaign with the goal "${m.goal}".${plan.strategy ? ` Positioning: ${plan.strategy.positioning} Big idea every ad carries: ${plan.strategy.bigIdea}` : ""}
Make exactly one ad for each of these briefs, in this order and format: ${JSON.stringify(wanted.map(({ format, persona, angle, hook, brief }) => ({ format, persona, angle, hook, brief })))}`,
      });
      made = ads.length;
    } catch (err) {
      failure = err;
      throw err;
    }
  });
  await waitForAdJob(p.id);
  if (failure) throw failure;
  return made;
}

/** The next video ad of this goal that still has to be filmed and rendered. */
export async function nextUnfilmed(missionId: string) {
  const db = await getDb();
  const [ad] = await db
    .select()
    .from(schema.ads)
    .where(and(eq(schema.ads.missionId, missionId), inArray(schema.ads.format, VIDEO_AD_FORMATS), isNull(schema.ads.resourceId), isNull(schema.ads.error)))
    .orderBy(asc(schema.ads.createdAt))
    .limit(1);
  return ad ?? null;
}

export const filmAd = finishVideoAd;
