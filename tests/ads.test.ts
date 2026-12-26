import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import { getLimits, saveSecret, setSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { createFileResource } from "@/services/resources";
import { listIntegrations } from "@/services/integrations";
import { findFfmpeg } from "@/media/video";
import { pickPalette, scanBrand } from "@/ads/brand-scan";
import { getProject } from "@/ads/generate";
import { goLive, launchAds, pauseAds, pauseCampaign, prepareLaunch, syncResults } from "@/ads/launch";
import { testMeta } from "@/ads/meta";
import { createProject, listProjects, startGenerate, startRemix, startResearch, startVariations, waitForAdJob } from "@/ads/projects";
import { judge, stopCheck, toMetrics } from "@/ads/scoring";
import { renderStaticAd } from "@/ads/templates";
import { setupStub } from "./helpers/setup";
import { startStubMeta, STUB_META_TOKEN } from "./helpers/stub-meta.mjs";

const run = promisify(execFile);
let llm: Awaited<ReturnType<typeof setupStub>>;
let meta: Awaited<ReturnType<typeof startStubMeta>>;
const prompts: { system: string; user: string }[] = [];

/** The stub AI answers each Ads Studio step with a fixed, valid response, and records what it was asked. */
function adsBrain(req: { messages: { role: string; content: string }[] }) {
  const system = req.messages[0].content;
  const user = req.messages.at(-1)!.content;
  prompts.push({ system, user });
  const reply = (v: unknown) => ({ content: JSON.stringify(v) });
  if (system.includes("brand strategist")) {
    return reply({ name: "Acme Glow", oneLiner: "A vitamin C serum for dull skin.", products: ["Vitamin C serum"], audience: "Adults with dull skin", tone: ["warm", "clear"], valueProps: ["Brighter skin"], proofPoints: ["Founded by two chemists"], offers: ["Free shipping over $40"], avoid: ["Medical claims"] });
  }
  if (system.includes("direct competitors")) return reply({ competitors: [{ name: "Rival Serum", url: "https://rival.test" }, { name: "Acme Glow" }, { name: "Other Co" }] });
  if (system.includes("performance-marketing strategist")) {
    return reply({
      personas: [{ name: "Busy professional", summary: "Little time", pains: ["Dull skin"], desires: ["Quick routine"], objections: ["Serums go orange"], hooks: ["Two drops, done"], underserved: "true" }],
      angles: [{ name: "Stability", why: "Rivals' serums oxidise" }],
      gaps: ["Nobody talks about sensitive skin"],
    });
  }
  if (system.includes("ad creative strategist") || system.includes("variations of a proven ad")) {
    const n = Number(/Write (\d+)/.exec(user)?.[1] ?? /write (\d+) original/.exec(user)?.[1] ?? 2);
    const kinds = [
      { format: "static", template: "bold", visual: { sub: "Two drops a day" } },
      { format: "static", template: "split", visual: { before: "Dull, tired skin", after: "A brighter routine", beforeLabel: "Before", afterLabel: "With Acme" } },
      { format: "static", template: "notes", visual: { title: "Morning routine", items: "Cleanse\nTwo drops of serum\nSunscreen" } },
      { format: "static", template: "post", visual: { text: "We made a vitamin C serum for people with no time." } },
      { format: "meme", template: "meme", visual: { top: "Me buying another serum", bottom: "It turned orange again" } },
      { format: "video", template: "video", visual: {}, scenes: [{ onScreenText: "Two drops", visual: "Hand with dropper", aiPrompt: "Macro shot of a dropper", durationSec: 2 }, { onScreenText: "Glow", visual: "Face in sunlight", aiPrompt: "Woman smiling in morning light", durationSec: 3 }] },
    ];
    return reply({
      ads: Array.from({ length: n }, (_, i) => ({ ...kinds[i % kinds.length], persona: "Busy professional", angle: "Stability", hook: `Hook number ${i + 1}`, headline: "Brighter skin", primaryText: "Two drops a day.", cta: i % 2 ? "shop_now" : "NOT_A_CTA", imagePrompt: "A serum bottle on a sink" })),
    });
  }
  return reply({});
}

async function waitJob(projectId: string) {
  await waitForAdJob(projectId);
  return getProject(projectId);
}

async function readyProject() {
  const p = await createProject(`${meta.url}/`, []);
  return waitJob(p.id);
}

function useMeta() {
  Object.assign(process.env, { META_ACCESS_TOKEN: STUB_META_TOKEN, META_AD_ACCOUNT_ID: "123456789", META_PAGE_ID: "987654321", META_GRAPH_URL: meta.url });
}
function clearMeta() {
  for (const k of ["META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID", "META_PAGE_ID", "META_GRAPH_URL"]) delete process.env[k];
}

beforeAll(async () => {
  llm = await setupStub();
  llm.state.brain = adsBrain;
  meta = await startStubMeta();
  process.env.PM_TEST_ALLOW_LOCAL_FETCH = "1";
  process.env.TAVILY_BASE_URL = `${meta.url}/tavily`;
  process.env.META_POLL_MS = "20";
  process.env.TAVILY_API_KEY = "tvly-test";
});

beforeEach(() => {
  clearMeta();
  meta.state.failCreative = false;
  meta.state.adLibrary = true;
});

afterAll(async () => {
  await llm.close();
  await meta.close();
  delete process.env.PM_TEST_ALLOW_LOCAL_FETCH;
  await rm(process.env.STORAGE_DIR!, { recursive: true, force: true });
});

describe("results math", () => {
  it("turns Meta's numbers into ad metrics", () => {
    const m = toMetrics({
      ad_id: "1",
      impressions: "10000",
      spend: "500",
      inline_link_clicks: "200",
      actions: [{ action_type: "video_view", value: "3000" }, { action_type: "purchase", value: "10" }, { action_type: "omni_purchase", value: "10" }],
      purchase_roas: [{ action_type: "omni_purchase", value: "2.4" }],
      video_thruplay_watched_actions: [{ action_type: "video_view", value: "600" }],
    });
    expect(m).toMatchObject({ impressions: 10000, spend: 500, clicks: 200, ctr: 0.02, cpc: 2.5, conversions: 10, cpa: 50, roas: 2.4, thumbstop: 0.3, holdRate: 0.2 });
  });

  it("does not judge ads without enough impressions", () => {
    const base = toMetrics({ ad_id: "x", impressions: "500", spend: "10", inline_link_clicks: "20" });
    expect(judge([{ id: "a", metrics: base }, { id: "b", metrics: base }]).measure).toBeNull();
  });

  it("uses ROAS when sales are tracked, otherwise click-through rate", () => {
    const ad = (impr: string, clicks: string, roas?: string) => toMetrics({ ad_id: "x", impressions: impr, spend: "100", inline_link_clicks: clicks, purchase_roas: roas ? [{ action_type: "omni_purchase", value: roas }] : undefined });
    const byRoas = judge([{ id: "a", metrics: ad("2000", "10", "4") }, { id: "b", metrics: ad("2000", "90", "1") }, { id: "c", metrics: ad("2000", "40", "2") }]);
    expect(byRoas).toEqual({ measure: "ROAS", verdicts: { a: "winner", b: "loser", c: "learning" } });
    const byCtr = judge([{ id: "a", metrics: ad("2000", "80") }, { id: "b", metrics: ad("2000", "20") }, { id: "c", metrics: ad("2000", "40") }]);
    expect(byCtr).toEqual({ measure: "click-through rate", verdicts: { a: "winner", b: "loser", c: "learning" } });
  });
});

describe("stop rule", () => {
  const spent = (spend: string, results = 0) => toMetrics({ ad_id: "x", impressions: "300", spend, actions: results ? [{ action_type: "lead", value: String(results) }] : undefined });
  it("waits, then warns at twice the target cost, then says stop at three times with no result", () => {
    expect(stopCheck(spent("900"), 500)).toBeNull();
    expect(stopCheck(spent("1000"), 500)?.level).toBe("watch");
    expect(stopCheck(spent("1500"), 500)).toEqual({ level: "stop", reason: "Spent 3x the target cost with no result" });
    expect(stopCheck(spent("9000"), null)).toBeNull();
  });
  it("stops an ad whose results cost far too much, and keeps one near the target", () => {
    expect(stopCheck(spent("2000", 2), 500)?.level).toBe("stop");
    expect(stopCheck(spent("2000", 3), 500)).toBeNull();
  });
  it("marks such an ad as a loser, even alone and with few impressions", () => {
    expect(judge([{ id: "a", metrics: spent("1500") }], 1000, 500).verdicts).toEqual({ a: "loser" });
    expect(judge([{ id: "a", metrics: spent("1500") }]).verdicts).toEqual({ a: "learning" });
  });
});

describe("brand scan", () => {
  it("picks the most used vivid color and the darkest color", () => {
    expect(pickPalette(".a{color:#E4572E}.b{color:#e4572e}.c{color:#1b1b3a}.d{color:#fff}.e{color:#2E86AB}")).toEqual({ primary: "#E4572E", ink: "#1B1B3A", accent: "#2E86AB" });
    expect(pickPalette(".a{color:#ffffff}.b{color:#000}")).toBeNull();
  });

  it("reads the site, two inner pages and its stylesheet, and only same-site links", async () => {
    const before = meta.requests.length;
    const brand = await scanBrand(`${meta.url}/`);
    expect(brand).toMatchObject({ name: "Acme Glow", products: ["Vitamin C serum"], palette: { primary: "#E4572E", ink: "#1B1B3A" }, logoUrl: `${meta.url}/favicon.png` });
    const asked = prompts.findLast((p) => p.system.includes("brand strategist"))!.user;
    expect(asked).toContain("Glow in 14 days");
    expect(asked).toContain("Founded by two chemists");
    expect(asked).toContain("15% vitamin C");
    expect(asked).not.toContain("elsewhere.test/x\n");
    expect(meta.requests.length).toBe(before);
  });

  it("refuses private addresses and redirect loops", async () => {
    delete process.env.PM_TEST_ALLOW_LOCAL_FETCH;
    await expect(scanBrand(`${meta.url}/`)).rejects.toThrow(/Private addresses/);
    process.env.PM_TEST_ALLOW_LOCAL_FETCH = "1";
    await expect(scanBrand(`${meta.url}/redirect-loop`)).rejects.toThrow(/redirects too many times/);
  });
});

describe("research", () => {
  it("finds competitors, reads what customers say, and keeps the brand out of its own competitor list", async () => {
    const p = await readyProject();
    expect(p.status).toBe("ready");
    await startResearch(p.id);
    const done = await waitJob(p.id);
    const r = done.research!;
    expect(r.competitors.map((c) => c.name)).toEqual(["Rival Serum", "Other Co"]);
    expect(r.personas[0]).toMatchObject({ name: "Busy professional", underserved: true });
    expect(r.sources.length).toBeGreaterThan(0);
    expect(r.notes.join(" ")).toMatch(/Competitor ads were not searched/);
    const synthesis = prompts.findLast((x) => x.system.includes("performance-marketing strategist"))!.user;
    expect(synthesis).toContain("turn orange");
  });

  it("adds competitor ads from Meta's Ad Library, longest-running first", async () => {
    useMeta();
    const p = await readyProject();
    await startResearch(p.id, ["Rival Serum"]);
    const r = (await waitJob(p.id)).research!;
    expect(r.competitorAds.length).toBe(2);
    expect(r.competitorAds[0].daysRunning).toBeGreaterThan(r.competitorAds[1].daysRunning!);
    const call = meta.requests.find((x) => x.path === "ads_archive")!;
    expect(call.params).toMatchObject({ search_terms: "Rival Serum", ad_type: "ALL", ad_active_status: "ACTIVE", ad_reached_countries: '["DE","FR","IE","NL"]' });
  });

  it("explains an Ad Library permission problem instead of failing", async () => {
    useMeta();
    meta.state.adLibrary = false;
    const p = await readyProject();
    await startResearch(p.id, ["Rival Serum"]);
    const done = await waitJob(p.id);
    expect(done.status).toBe("ready");
    expect(done.research!.notes.join(" ")).toMatch(/Meta Ad Library: The access token lacks a permission/);
  });
});

describe("making ads", () => {
  it("draws every static template at feed size", async () => {
    for (const template of ["bold", "split", "notes", "post", "meme"] as const) {
      const png = await renderStaticAd({ template, hook: "A hook", headline: "Headline", visual: { items: "a\nb", top: "t", bottom: "b" }, brandName: "Acme <Glow> & Co" });
      expect(await sharp(png).metadata()).toMatchObject({ width: 1080, height: 1350, format: "png" });
    }
  });

  it("makes statics, memes and a finished video, and cleans up what the AI sends", async () => {
    const p = await readyProject();
    startGenerate(p.id, { count: 6, formats: ["static", "meme", "video"], useAiImages: false });
    await waitJob(p.id);
    const db = await getDb();
    const ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    expect(ads.map((a) => a.template).sort()).toEqual(["bold", "meme", "notes", "post", "split", "video"]);
    expect(ads.every((a) => a.status === "draft")).toBe(true);
    expect(ads.filter((a) => a.format !== "video").every((a) => a.resourceId)).toBe(true);
    expect(new Set(ads.map((a) => a.cta))).toEqual(new Set(["LEARN_MORE", "SHOP_NOW"]));
    const video = ads.find((a) => a.format === "video")!;
    expect(video.error).toBeNull();
    expect(video.resourceId).toBeTruthy();
    const [vp] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, video.videoProjectId!));
    expect(vp.plan!.scenes.map((s) => s.aiPrompt)).toEqual(["Macro shot of a dropper", "Woman smiling in morning light"]);
    const asked = prompts.findLast((x) => x.system.includes("ad creative strategist"))!;
    expect(asked.system).toMatch(/No invented numbers, reviews, testimonials/);
    expect(asked.user).toContain("No research yet. Work from the brand profile.");
    expect(asked.user).toContain("Founded by two chemists");
  });

  it("only uses the formats that were asked for", async () => {
    const p = await readyProject();
    startGenerate(p.id, { count: 4, formats: ["meme"], useAiImages: false });
    await waitJob(p.id);
    const db = await getDb();
    const ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    expect(ads.every((a) => a.format === "meme")).toBe(true);
  });

  it("remixes a competitor ad without copying it", async () => {
    const p = await readyProject();
    startRemix(p.id, { text: "Tired of serums that turn orange? Ours stays stable.", competitor: "Rival", count: 2, useAiImages: false });
    await waitJob(p.id);
    const asked = prompts.findLast((x) => x.system.includes("Do not copy the competitor's wording"))!;
    expect(asked.user).toContain("turn orange");
    const db = await getDb();
    expect((await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id))).length).toBe(2);
  });

  it("refuses AI photos when no image provider is set up", async () => {
    const p = await readyProject();
    startGenerate(p.id, { count: 1, formats: ["static"], useAiImages: true });
    const done = await waitJob(p.id);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/No AI image provider/);
  });
});

async function approvedProject(extraVideo = false) {
  const p = await readyProject();
  startGenerate(p.id, { count: 2, formats: ["static"], useAiImages: false });
  await waitJob(p.id);
  const db = await getDb();
  let ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
  if (extraVideo) {
    const ffmpeg = (await findFfmpeg())!;
    const dir = await mkdtemp(path.join(os.tmpdir(), "pm-ad-"));
    const file = path.join(dir, "ad.mp4");
    await run(ffmpeg, ["-y", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=24:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
    const res = await createFileResource({ title: "Video ad", category: "campaign", trustLevel: "draft", fileName: "ad.mp4", data: await readFile(file) });
    await rm(dir, { recursive: true, force: true });
    const [v] = await db.insert(schema.ads).values({ projectId: p.id, format: "video", template: "video", hook: "Video hook", headline: "Watch", primaryText: "See it", resourceId: res.id }).returning();
    ads = [...ads, v];
  }
  for (const a of ads) await db.update(schema.ads).set({ status: "approved" }).where(eq(schema.ads.id, a.id));
  return { p, adIds: ads.map((a) => a.id) };
}

describe("launching on Meta", () => {
  it("checks the budget limit, readiness and setup before calling Meta", async () => {
    const { p, adIds } = await approvedProject();
    const limits = await getLimits();
    await expect(prepareLaunch(p.id, { adIds, dailyBudget: limits.maxDailyAdBudget + 1, countries: ["IN"], link: "https://acme.test" })).rejects.toMatchObject({ code: "BUDGET_LIMIT" });
    await expect(prepareLaunch(p.id, { adIds, dailyBudget: 100, countries: ["IN"], link: "http://acme.test" })).rejects.toThrow(/https/);
    await expect(prepareLaunch(p.id, { adIds, dailyBudget: 100, countries: ["IN"], link: "https://acme.test" })).rejects.toMatchObject({ code: "META_NOT_CONFIGURED" });
    const db = await getDb();
    await db.update(schema.ads).set({ status: "draft" }).where(eq(schema.ads.id, adIds[0]));
    useMeta();
    await expect(prepareLaunch(p.id, { adIds, dailyBudget: 100, countries: ["IN"], link: "https://acme.test" })).rejects.toMatchObject({ code: "NOT_READY" });
  });

  it("builds a paused campaign, an ad set in the account's minor units, and one ad per creative", async () => {
    useMeta();
    const { p, adIds } = await approvedProject(true);
    const from = meta.requests.length;
    await launchAds(p.id, { adIds, dailyBudget: 750, countries: ["IN", "AE"], link: "https://acme.test/serum" });
    const done = await waitJob(p.id);
    expect(done.status).toBe("ready");
    expect(done.meta).toMatchObject({ dailyBudget: 750, countries: ["IN", "AE"], live: false });
    const sent = meta.requests.slice(from).filter((r) => r.method === "POST");
    const campaign = sent.find((r) => r.path.endsWith("/campaigns"))!;
    expect(campaign.params).toMatchObject({ status: "PAUSED", objective: "OUTCOME_TRAFFIC", special_ad_categories: "[]" });
    const adset = JSON.parse(JSON.stringify(sent.find((r) => r.path.endsWith("/adsets"))!.params));
    expect(adset).toMatchObject({ daily_budget: "75000", campaign_id: done.meta!.campaignId, optimization_goal: "LINK_CLICKS" });
    expect(JSON.parse(adset.targeting).geo_locations.countries).toEqual(["IN", "AE"]);
    const creatives = sent.filter((r) => r.path.endsWith("/adcreatives")).map((r) => JSON.parse(r.params.object_story_spec));
    expect(creatives.filter((c) => c.link_data)).toHaveLength(2);
    expect(creatives[0]).toMatchObject({ page_id: "987654321", link_data: { link: "https://acme.test/serum", message: "Two drops a day.", call_to_action: { value: { link: "https://acme.test/serum" } } } });
    const videoCreative = creatives.find((c) => c.video_data)!;
    expect(videoCreative.video_data).toMatchObject({ title: "Watch", message: "See it" });
    expect(videoCreative.video_data.image_hash).toMatch(/^hash/);
    expect(sent.filter((r) => r.path.endsWith("/advideos"))).toHaveLength(1);
    expect(sent.filter((r) => r.path.endsWith("/ads")).every((r) => r.params.status === "ACTIVE")).toBe(true);
    const db = await getDb();
    const ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    expect(ads.every((a) => a.status === "launched" && a.metaAdId)).toBe(true);
    // Nothing turned the campaign on.
    expect(meta.objects.get(done.meta!.campaignId!)!.params.status).toBe("PAUSED");
  });

  it("records a rejected creative on that ad and carries on with the others", async () => {
    useMeta();
    const { p, adIds } = await approvedProject();
    meta.state.failCreative = true;
    await launchAds(p.id, { adIds, dailyBudget: 100, countries: ["IN"] , link: "https://acme.test"});
    const done = await waitJob(p.id);
    expect(done.status).toBe("failed");
    const db = await getDb();
    const ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    expect(ads.map((a) => a.status)).toEqual(["failed", "failed"]);
    expect(ads[0].error).toMatch(/Page not linked: The Page is not connected/);
  });

  it("stops at the first ad when the token is rejected", async () => {
    useMeta();
    const { p, adIds } = await approvedProject();
    process.env.META_ACCESS_TOKEN = "wrong";
    await launchAds(p.id, { adIds, dailyBudget: 100, countries: ["IN"], link: "https://acme.test" });
    const done = await waitJob(p.id);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/rejected the access token/);
  });

  it("goes live only with the exact budget confirmed, and pauses", async () => {
    useMeta();
    const { p, adIds } = await approvedProject();
    await launchAds(p.id, { adIds, dailyBudget: 300, countries: ["IN"], link: "https://acme.test" });
    const launched = await waitJob(p.id);
    await expect(goLive(p.id, 3000)).rejects.toMatchObject({ code: "CONFIRM_BUDGET" });
    await goLive(p.id, 300);
    expect(meta.objects.get(launched.meta!.campaignId!)!.params.status).toBe("ACTIVE");
    expect((await getProject(p.id)).meta!.live).toBe(true);
    await pauseCampaign(p.id);
    expect(meta.objects.get(launched.meta!.campaignId!)!.params.status).toBe("PAUSED");
  });

  it("will not go live if the limit was lowered after launch", async () => {
    useMeta();
    const { p, adIds } = await approvedProject();
    await launchAds(p.id, { adIds, dailyBudget: 300, countries: ["IN"], link: "https://acme.test" });
    await waitJob(p.id);
    const before = await getLimits();
    await setSetting("limits", { ...before, maxDailyAdBudget: 100 });
    await expect(goLive(p.id, 300)).rejects.toMatchObject({ code: "BUDGET_LIMIT" });
    await setSetting("limits", before);
  });
});

describe("learning from results", () => {
  it("reads results, picks a winner and a loser, keeps the lessons and uses them next time", async () => {
    useMeta();
    const p = await readyProject();
    startGenerate(p.id, { count: 3, formats: ["static"], useAiImages: false });
    await waitJob(p.id);
    const db = await getDb();
    let ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    for (const a of ads) await db.update(schema.ads).set({ status: "approved" }).where(eq(schema.ads.id, a.id));
    await launchAds(p.id, { adIds: ads.map((a) => a.id), dailyBudget: 200, countries: ["IN"], link: "https://acme.test" });
    await waitJob(p.id);
    ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    const [a, b, c] = ads;
    meta.state.insights = [
      { ad_id: a.metaAdId, impressions: "5000", spend: "100", inline_link_clicks: "200" },
      { ad_id: b.metaAdId, impressions: "5000", spend: "100", inline_link_clicks: "40" },
      { ad_id: c.metaAdId, impressions: "5000", spend: "100", inline_link_clicks: "100" },
    ];
    const result = await syncResults(p.id);
    expect(result).toEqual({ updated: 3, measure: "click-through rate" });
    ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    const byId = Object.fromEntries(ads.map((x) => [x.id, x]));
    expect(byId[a.id]).toMatchObject({ verdict: "winner", metrics: { ctr: 0.04, cpc: 0.5 } });
    expect(byId[b.id].verdict).toBe("loser");
    expect(byId[c.id].verdict).toBe("learning");
    let project = await getProject(p.id);
    expect(project.learnings.map((l) => l.kind).sort()).toEqual(["loser", "winner"]);
    // Syncing again does not repeat the same lessons.
    await syncResults(p.id);
    project = await getProject(p.id);
    expect(project.learnings).toHaveLength(2);

    expect(await pauseAds(p.id, [b.id])).toBe(1);
    expect(meta.objects.get(b.metaAdId!)!.params.status).toBe("PAUSED");

    startVariations(p.id, a.id, 3, false);
    await waitJob(p.id);
    const variations = await db.select().from(schema.ads).where(eq(schema.ads.parentAdId, a.id));
    expect(variations).toHaveLength(3);
    const asked = prompts.findLast((x) => x.system.includes("variations of a proven ad"))!.user;
    expect(asked).toContain("CTR 4.00%");
    expect(asked).toContain("WINNER:");

    startGenerate(p.id, { count: 1, formats: ["static"], useAiImages: false });
    await waitJob(p.id);
    expect(prompts.findLast((x) => x.system.includes("ad creative strategist"))!.user).toMatch(/What results have taught us so far[\s\S]*LOSER:/);
  });
});

describe("Meta setup", () => {
  it("lists Meta on the Integrations page and tests the connection without spending", async () => {
    let item = (await listIntegrations()).find((i) => i.id === "meta-ads")!;
    expect(item.status).toBe("not_configured");
    useMeta();
    item = (await listIntegrations()).find((i) => i.id === "meta-ads")!;
    expect(item).toMatchObject({ status: "ready", testable: true });
    expect(await testMeta()).toEqual({ ok: true, account: "Acme Ads", currency: "INR", page: "Acme Glow Page" });
    process.env.META_ACCESS_TOKEN = "wrong";
    await expect(testMeta()).rejects.toThrow(/rejected the access token/);
  });

  it("marks a job that was stopped by a restart as failed", async () => {
    const db = await getDb();
    const [row] = await db.insert(schema.adProjects).values({ name: "stuck", url: "x.test", status: "researching" }).returning();
    await listProjects();
    expect((await getProject(row.id)).error).toMatch(/server restarted/);
  });

  it("keeps the Plinkmind logo off other brands' ads", async () => {
    const p = await readyProject();
    startGenerate(p.id, { count: 1, formats: ["static"], useAiImages: false });
    await waitJob(p.id);
    const db = await getDb();
    const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, ad.resourceId!));
    const png = await getStorage().read(file.storageKey!);
    // A "bold" ad always has a photo now; with the same photo and no logo, the pictures match exactly.
    const [bg] = await db.select().from(schema.resources).where(eq(schema.resources.id, ad.visual._bg));
    const background = await getStorage().read(bg.storageKey!);
    const plain = await renderStaticAd({ template: "bold", hook: ad.hook, headline: ad.headline, visual: ad.visual, brandName: "Acme Glow", primary: "#E4572E", ink: "#1B1B3A", background });
    expect(Buffer.compare(png, plain)).toBe(0);
  });
});
