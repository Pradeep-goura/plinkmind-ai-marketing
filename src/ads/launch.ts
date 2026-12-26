// Puts approved ads into Meta, reads their results and learns from them.
// Spending rules: everything is created inside a PAUSED campaign. Only "Go live", confirmed by a person
// with the exact daily budget, turns the campaign on, and the budget can never exceed the limit in Settings.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { AdLearning } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { requireFlag } from "@/lib/flags";
import { getLimits } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { findFfmpeg } from "@/media/video";
import { getProject } from "./generate";
import { adInsights, budgetOffset, createAd, createAdSet, createCampaign, createCreative, getAdAccount, graph, metaConfigOrThrow, MetaError, setStatus, uploadImage, uploadVideo, waitForVideo } from "./meta";
import { startJob } from "./projects";
import { agentLog } from "./log";
import { judge, stopCheck, toMetrics } from "./scoring";
import { currentWorkspace } from "@/workspace/context";

const run = promisify(execFile);

function asApiError(err: unknown): never {
  if (err instanceof MetaError) throw new ApiError(err.code === "NOT_CONFIGURED" ? 400 : 502, err.message, err.code === "NOT_CONFIGURED" ? "META_NOT_CONFIGURED" : "META_ERROR");
  throw err;
}

/** The first frame of a video, which Meta needs as the ad's thumbnail. */
async function thumbnail(videoPath: string) {
  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) throw new ApiError(500, "ffmpeg is missing, so the video thumbnail cannot be made.", "NO_FFMPEG");
  const dir = await mkdtemp(path.join(os.tmpdir(), "pm-thumb-"));
  try {
    const out = path.join(dir, "thumb.png");
    await run(ffmpeg, ["-y", "-ss", "0.5", "-i", videoPath, "-frames:v", "1", out]);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export type LaunchInput = { adIds: string[]; dailyBudget: number; countries: string[]; link?: string };

/** Checks everything that can be checked before any request goes to Meta. */
export async function prepareLaunch(projectId: string, input: LaunchInput) {
  await requireFlag("adLaunch");
  const p = await getProject(projectId);
  const limits = await getLimits();
  if (!(input.dailyBudget > 0)) throw new ApiError(400, "Enter a daily budget above 0.", "VALIDATION");
  if (input.dailyBudget > limits.maxDailyAdBudget) throw new ApiError(400, `The daily budget is above your limit of ${limits.maxDailyAdBudget}. Lower it, or raise the limit in Settings, under Usage and approval.`, "BUDGET_LIMIT");
  const link = input.link?.trim() || p.brand?.url || p.url;
  if (!/^https:\/\//.test(link)) throw new ApiError(400, "The ad link must be a full https:// address.", "VALIDATION");
  const db = await getDb();
  const rows = await db.select().from(schema.ads).where(and(eq(schema.ads.projectId, p.id), inArray(schema.ads.id, input.adIds)));
  if (!rows.length) throw new ApiError(400, "Select at least one ad.", "VALIDATION");
  const notReady = rows.filter((r) => !["approved", "failed"].includes(r.status) || !r.resourceId);
  if (notReady.length) throw new ApiError(400, `${notReady.length} selected ad(s) are not ready. Only approved ads with a finished image or rendered video can launch.`, "NOT_READY");
  const cfg = await metaConfigOrThrow().catch(asApiError);
  return { p, rows, link, cfg };
}

export async function launchAds(projectId: string, input: LaunchInput) {
  const { p, rows, link, cfg } = await prepareLaunch(projectId, input);
  const db = await getDb();
  await db.update(schema.ads).set({ status: "launching", error: null }).where(inArray(schema.ads.id, rows.map((r) => r.id)));
  startJob(projectId, "launching", async () => {
    const account = await getAdAccount(cfg);
    const budgetMinor = Math.round(input.dailyBudget * budgetOffset(account.currency));
    await agentLog(p.id, `Connected to ad account "${account.name}" (${account.currency})`);
    let { campaignId, adsetId } = p.meta ?? {};
    if (!campaignId) await agentLog(p.id, "Creating a paused campaign");
    if (!campaignId) campaignId = await createCampaign(cfg, `${currentWorkspace().owner ? "Plinkmind " : ""}Ads Studio: ${p.name}`);
    if (!adsetId) {
      adsetId = await createAdSet(cfg, { campaignId, name: `${p.name}: ${input.countries.join(", ")}`, dailyBudgetMinor: budgetMinor, countries: input.countries });
    } else {
      await graph(cfg, "POST", adsetId, { daily_budget: budgetMinor, targeting: { geo_locations: { countries: input.countries }, age_min: 18, age_max: 65, targeting_automation: { advantage_audience: 1 } } });
    }
    await db.update(schema.adProjects).set({ meta: { ...(p.meta ?? {}), campaignId, adsetId, dailyBudget: input.dailyBudget, countries: input.countries, live: p.meta?.live ?? false }, updatedAt: new Date() }).where(eq(schema.adProjects.id, p.id));

    const storage = getStorage();
    let launched = 0;
    for (const ad of rows) {
      try {
        const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, ad.resourceId!));
        if (!file?.storageKey) throw new Error("The ad's file is missing from the library.");
        const name = `${ad.format}: ${ad.hook.slice(0, 60)}`;
        let creativeId: string;
        if (file.mimeType?.startsWith("video/")) {
          const videoId = await uploadVideo(cfg, await storage.read(file.storageKey), name);
          await waitForVideo(cfg, videoId);
          const thumbHash = await uploadImage(cfg, await thumbnail(storage.localPath(file.storageKey)), `${name} thumbnail`);
          creativeId = await createCreative(cfg, { name, link, message: ad.primaryText, headline: ad.headline, cta: ad.cta, videoId, thumbHash });
        } else {
          const imageHash = await uploadImage(cfg, await storage.read(file.storageKey), name);
          creativeId = await createCreative(cfg, { name, link, message: ad.primaryText, headline: ad.headline, cta: ad.cta, imageHash });
        }
        const metaAdId = await createAd(cfg, { name, adsetId, creativeId });
        await agentLog(p.id, `Uploaded "${ad.hook}" to Meta`);
        await db.update(schema.ads).set({ status: "launched", metaAdId, metaCreativeId: creativeId, error: null, updatedAt: new Date() }).where(eq(schema.ads.id, ad.id));
        launched++;
      } catch (err) {
        await db.update(schema.ads).set({ status: "failed", error: (err instanceof Error ? err.message : "Launch failed.").slice(0, 500), updatedAt: new Date() }).where(eq(schema.ads.id, ad.id));
        await agentLog(p.id, `Meta refused "${ad.hook}": ${err instanceof Error ? err.message : "unknown error"}`, "error");
        // A wrong token or missing permission will fail every ad the same way, so stop early.
        if (err instanceof MetaError && ["AUTH", "PERMISSION", "RATE_LIMIT"].includes(err.code)) {
          await db.update(schema.ads).set({ status: "approved", error: "Not launched, because an earlier ad failed." }).where(and(inArray(schema.ads.id, rows.map((r) => r.id)), eq(schema.ads.status, "launching")));
          throw err;
        }
      }
    }
    await agentLog(p.id, `${launched} of ${rows.length} ad(s) are in Meta, paused. Nothing spends until you select Go live.`, "done");
    await logActivity({ action: "Ads sent to Meta", detail: `${p.name}: ${launched} of ${rows.length} ads, campaign ${campaignId}, paused until Go live`, actor: "user" });
    if (!launched) throw new Error("No ad could be launched. Each ad shows the reason.");
  });
}

/** Turns spending on. The person must confirm the exact daily budget shown to them. */
export async function goLive(projectId: string, confirmBudget: number) {
  await requireFlag("adLaunch");
  const p = await getProject(projectId);
  if (!p.meta?.campaignId) throw new ApiError(400, "Launch some ads first.", "VALIDATION");
  if (Number(confirmBudget) !== p.meta.dailyBudget) throw new ApiError(400, `Confirm the daily budget of ${p.meta.dailyBudget} to go live.`, "CONFIRM_BUDGET");
  const limits = await getLimits();
  if ((p.meta.dailyBudget ?? 0) > limits.maxDailyAdBudget) throw new ApiError(400, `The daily budget is above your limit of ${limits.maxDailyAdBudget}.`, "BUDGET_LIMIT");
  const cfg = await metaConfigOrThrow().catch(asApiError);
  await setStatus(cfg, p.meta.campaignId, "ACTIVE").catch(asApiError);
  const db = await getDb();
  await db.update(schema.adProjects).set({ meta: { ...p.meta, live: true }, updatedAt: new Date() }).where(eq(schema.adProjects.id, p.id));
  await agentLog(p.id, `You turned the campaign on, at ${p.meta.dailyBudget} a day`, "done");
  await logActivity({ action: "Ads went live", detail: `${p.name}: campaign ${p.meta.campaignId}, daily budget ${p.meta.dailyBudget}`, actor: "user" });
}

export async function pauseCampaign(projectId: string) {
  const p = await getProject(projectId);
  if (!p.meta?.campaignId) throw new ApiError(400, "Nothing is launched yet.", "VALIDATION");
  const cfg = await metaConfigOrThrow().catch(asApiError);
  await setStatus(cfg, p.meta.campaignId, "PAUSED").catch(asApiError);
  const db = await getDb();
  await db.update(schema.adProjects).set({ meta: { ...p.meta, live: false }, updatedAt: new Date() }).where(eq(schema.adProjects.id, p.id));
  await logActivity({ action: "Ads paused", detail: `${p.name}: campaign ${p.meta.campaignId}`, actor: "user" });
}

/** The most the owner wants to pay for one result (a sale or lead), for the stop rule. Null turns the rule off. */
export async function setTargetCost(projectId: string, targetCpa: number | null) {
  const p = await getProject(projectId);
  const db = await getDb();
  await db.update(schema.adProjects).set({ meta: { ...(p.meta ?? {}), targetCpa }, updatedAt: new Date() }).where(eq(schema.adProjects.id, p.id));
}

/** Pauses single ads, for example the ones results marked as losers. Pausing never adds spend. */
export async function pauseAds(projectId: string, adIds: string[]) {
  const db = await getDb();
  const rows = await db.select().from(schema.ads).where(and(eq(schema.ads.projectId, projectId), inArray(schema.ads.id, adIds), isNotNull(schema.ads.metaAdId)));
  const cfg = await metaConfigOrThrow().catch(asApiError);
  for (const r of rows) {
    await setStatus(cfg, r.metaAdId!, "PAUSED").catch(asApiError);
    await db.update(schema.ads).set({ status: "paused", updatedAt: new Date() }).where(eq(schema.ads.id, r.id));
  }
  await logActivity({ action: "Ads paused", detail: `${rows.length} ad(s)`, actor: "user" });
  return rows.length;
}

function lessonFor(ad: typeof schema.ads.$inferSelect, kind: "winner" | "loser", measure: string) {
  const m = ad.metrics!;
  const stat = measure === "ROAS" ? `ROAS ${m.roas}` : measure === "cost per result" ? (m.cpa ? `cost per result ${m.cpa}` : `spent ${m.spend} with no result`) : `CTR ${(m.ctr * 100).toFixed(2)}%`;
  return `${ad.format}/${ad.template} for "${ad.persona}", angle "${ad.angle}", hook "${ad.hook}" (${stat}${m.thumbstop ? `, thumbstop ${(m.thumbstop * 100).toFixed(0)}%` : ""})`;
}

/** Reads results from Meta, marks winners and losers, and keeps what they teach for the next batch. */
export async function syncResults(projectId: string) {
  const p = await getProject(projectId);
  const db = await getDb();
  const rows = await db.select().from(schema.ads).where(and(eq(schema.ads.projectId, p.id), isNotNull(schema.ads.metaAdId)));
  if (!rows.length) return { updated: 0, measure: null as string | null };
  const cfg = await metaConfigOrThrow().catch(asApiError);
  const insights = await adInsights(cfg, rows.map((r) => r.metaAdId!)).catch(asApiError);
  const now = new Date();
  const withMetrics = rows.map((r) => {
    const hit = insights.find((i) => i.ad_id === r.metaAdId);
    return { ...r, metrics: hit ? toMetrics(hit, now) : r.metrics };
  });
  const { verdicts, measure } = judge(withMetrics.map((r) => ({ id: r.id, metrics: r.metrics })), 1000, p.meta?.targetCpa);
  const learnings: AdLearning[] = [...p.learnings];
  for (const r of withMetrics) {
    const verdict = verdicts[r.id];
    await db.update(schema.ads).set({ metrics: r.metrics, verdict, updatedAt: now }).where(eq(schema.ads.id, r.id));
    const stopped = stopCheck(r.metrics, p.meta?.targetCpa)?.level === "stop";
    if ((measure || stopped) && (verdict === "winner" || verdict === "loser") && !learnings.some((l) => l.adId === r.id && l.kind === verdict)) {
      learnings.push({ at: now.toISOString(), kind: verdict, adId: r.id, summary: lessonFor(r, verdict, stopped ? "cost per result" : measure!) });
    }
  }
  await db.update(schema.adProjects).set({ learnings: learnings.slice(-40), meta: { ...(p.meta ?? {}), syncedAt: now.toISOString() }, updatedAt: now }).where(eq(schema.adProjects.id, p.id));
  const w = withMetrics.filter((r) => verdicts[r.id] === "winner").map((r) => `"${r.hook}"`);
  const l = withMetrics.filter((r) => verdicts[r.id] === "loser").length;
  await agentLog(p.id, measure ? `Read results for ${insights.length} ad(s), judged by ${measure}. ${w.length ? `Winner: ${w.join(", ")}.` : "No clear winner yet."}${l ? ` ${l} loser(s) to pause.` : ""}` : `Read results for ${insights.length} ad(s). Not enough impressions to compare them yet.${l ? ` ${l} to pause by your target cost.` : ""}`, "done");
  await logActivity({ action: "Ad results synced", detail: `${p.name}: ${insights.length} ads with results${measure ? `, judged by ${measure}` : ""}`, actor: "ads" });
  return { updated: insights.length, measure };
}
