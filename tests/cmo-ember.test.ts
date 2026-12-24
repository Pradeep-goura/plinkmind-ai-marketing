// The CMO and Ember as one team: one goal in, and a strategy, posts, ads and finished videos out.
import { rm } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { desc, eq } from "drizzle-orm";
import { LlmError } from "@/ai/llm";
import { DEFAULT_AGENTS } from "@/ai/agent-definitions";
import { getDb, schema } from "@/db";
import { seedDatabase } from "@/db/seed";
import { OWNER } from "@/workspace/context";
import { getProject } from "@/ads/generate";
import { waitForAdJob } from "@/ads/projects";
import { getStorage } from "@/lib/storage";
import { setSetting } from "@/lib/settings";
import { companyContext } from "@/cmo/agents";
import { chooseBrand, siteInGoal } from "@/cmo/ember";
import { createMission, drive, isDailyLimit, publish } from "@/cmo/engine";
import { buildMissionPack } from "@/cmo/export";
import { setupStub } from "./helpers/setup";
import { startStubMeta } from "./helpers/stub-meta.mjs";

let llm: Awaited<ReturnType<typeof setupStub>>;
let meta: Awaited<ReturnType<typeof startStubMeta>>;
const prompts: { system: string; user: string }[] = [];
let adsFail = false;

function brain(req: { messages: { role: string; content: string }[] }) {
  const system = req.messages[0].content;
  const user = req.messages.at(-1)!.content;
  prompts.push({ system, user });
  const reply = (v: unknown) => ({ content: JSON.stringify(v) });
  if (system.includes("brand strategist")) return reply({ name: "Acme Glow", oneLiner: "A vitamin C serum for dull skin.", products: ["Vitamin C serum"], audience: "Adults with dull skin", tone: ["warm"], valueProps: ["Brighter skin"], proofPoints: ["Founded by two chemists"], offers: [], avoid: [] });
  if (system.includes("direct competitors")) return reply({ competitors: [{ name: "Rival Serum" }] });
  if (system.includes("performance-marketing strategist")) return reply({ personas: [{ name: "Busy professional", summary: "Little time", pains: ["Dull skin"], desires: ["Quick routine"], objections: ["Serums go orange"], hooks: ["Two drops, done"], underserved: "true" }], angles: [{ name: "Stability", why: "Rivals' serums oxidise" }], gaps: ["Nobody talks about sensitive skin"] });
  if (system.includes("Chief Marketing Officer")) {
    return reply({
      // Weaker models send a string where a list is asked for, so some fields here are loose on purpose.
      strategy: { diagnosis: "They do not trust serums.", positioning: "The serum that stays fresh.", bigIdea: "Fresh to the last drop", keyMessages: "Two drops a day", audiences: { name: "Busy professional", pain: "Dull skin", message: "Two drops" }, competitorGaps: ["Sensitive skin"], funnel: [{ stage: "Reach", goal: "Stop them", content: "P1" }], roadmap: [{ when: "Week 1", focus: "Proof" }], experiments: ["Hook A or B"], budgetAdvice: "Test small first." },
      summary: "One post and two ads.", objective: "Reach", audience: "Busy professionals", pillars: ["Proof"], kpis: ["Reach"], needs: [],
      posts: [{ title: "Fresh serum", format: "image", channels: ["instagram"], day: 0, time: "09:30", pillar: "Proof", brief: "Show it." }],
      ads: [{ format: "video ad", persona: "Busy professional", angle: "Stability", hook: "Still clear", brief: "A dropper." }, { format: "picture", persona: "Busy professional", angle: "Speed", hook: "Two drops", brief: "A bottle." }],
    });
  }
  if (system.includes("You are the Copywriter")) return reply({ caption: "Fresh to the last drop.", linkedinText: "Fresh.", hashtags: ["skin"], onImageText: "Fresh", imagePrompt: "A serum bottle" });
  if (system.includes("You are the Reviewer")) return reply({ verdict: "approve", score: 8, notes: [] });
  if (system.includes("ad creative strategist")) {
    if (adsFail) return reply({ ads: "nothing useful" });
    return reply({ ads: [
      { format: "video", template: "video", visual: {}, persona: "Busy professional", angle: "Stability", hook: "Still clear", headline: "Stays fresh", primaryText: "Two drops a day.", cta: "LEARN_MORE", scenes: [{ onScreenText: "Two drops", visual: "Hand with dropper", aiPrompt: "Macro shot of a dropper", stockQuery: "serum dropper", durationSec: 2 }, { onScreenText: "Fresh", visual: "Face", aiPrompt: "Woman smiling", durationSec: 2 }] },
      { format: "static", template: "bold", visual: { sub: "Two drops" }, persona: "Busy professional", angle: "Speed", hook: "Two drops", headline: "Quick", primaryText: "Quick routine.", cta: "SHOP_NOW", imagePrompt: "A bottle" },
    ] });
  }
  return reply({});
}

const load = async (id: string) => (await (await getDb()).select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, id)))[0];
const adsOf = async (id: string) => (await getDb()).select().from(schema.ads).where(eq(schema.ads.missionId, id));

beforeAll(async () => {
  llm = await setupStub();
  llm.state.brain = brain;
  meta = await startStubMeta();
  Object.assign(process.env, { PM_TEST_ALLOW_LOCAL_FETCH: "1", TAVILY_BASE_URL: `${meta.url}/tavily`, TAVILY_API_KEY: "tvly-test", CMO_WEBSITE: `${meta.url}/` });
});

beforeEach(async () => {
  adsFail = false;
  await setSetting("cmo", { freeImages: false });
});

afterAll(async () => {
  await llm.close();
  await meta.close();
  for (const k of ["PM_TEST_ALLOW_LOCAL_FETCH", "TAVILY_BASE_URL", "TAVILY_API_KEY", "CMO_WEBSITE"]) delete process.env[k];
  await rm(process.env.STORAGE_DIR!, { recursive: true, force: true }).catch(() => {});
});

describe("the CMO and Ember as one team", () => {
  it("turns one goal into a strategy, a post and finished ads, without asking anything", async () => {
    const m = await createMission("Get more people to try the serum");
    await drive(m.id);
    const done = await load(m.id);
    expect(done.status).toBe("running");

    // Ember learned the brand and the market first, and the Strategist used it.
    const project = await getProject(done.plan!.adProjectId!);
    expect(project.brand?.name).toBe("Acme Glow");
    expect(project.research?.at).toBeTruthy();
    const asked = prompts.findLast((p) => p.system.includes("Chief Marketing Officer"))!;
    expect(asked.user).toContain("Nobody talks about sensitive skin");
    expect(done.plan!.strategy).toMatchObject({ bigIdea: "Fresh to the last drop", keyMessages: ["Two drops a day"], audiences: [{ name: "Busy professional" }] });
    expect(done.plan!.ads!.map((a) => a.format)).toEqual(["video", "static"]);

    // Ember got the strategy, and every ad is a finished file.
    expect(prompts.findLast((p) => p.system.includes("ad creative strategist"))!.user).toContain("Fresh to the last drop");
    const ads = await adsOf(m.id);
    expect(ads).toHaveLength(2);
    expect(ads.every((a) => a.resourceId && !a.error)).toBe(true);
    const video = ads.find((a) => a.format === "video")!;
    const [file] = await (await getDb()).select().from(schema.resources).where(eq(schema.resources.id, video.resourceId!));
    expect(file.mimeType).toBe("video/mp4");
    expect((await getStorage().read(file.storageKey!)).subarray(4, 8).toString()).toBe("ftyp");

    // Ready to launch, but nothing was sent to Meta: spending always needs the owner.
    expect(ads.every((a) => a.status === "approved" && !a.metaAdId)).toBe(true);
    expect(done.log.some((e) => e.agent === "Ember")).toBe(true);

    const zip = await JSZip.loadAsync((await buildMissionPack(m.id)).buffer);
    const names = Object.keys(zip.files);
    expect(names).toContain("strategy.md");
    expect(names.some((n) => n.startsWith("posts/P1") && n.endsWith(".png"))).toBe(true);
    expect(names.some((n) => n.startsWith("ads/") && n.endsWith(".mp4"))).toBe(true);
    expect(await zip.file("strategy.md")!.async("string")).toContain("Fresh to the last drop");
  }, 180000);

  it("does not scan or research again for the next goal, and goes on with the posts when the ads fail", async () => {
    adsFail = true;
    const before = prompts.filter((p) => /brand strategist|performance-marketing strategist/.test(p.system)).length;
    const m = await createMission("Second goal");
    await drive(m.id);
    expect(prompts.filter((p) => /brand strategist|performance-marketing strategist/.test(p.system)).length).toBe(before);
    const done = await load(m.id);
    expect(done.status).toBe("running");
    expect(done.plan!.adsWritten).toBe(true);
    expect(await adsOf(m.id)).toHaveLength(0);
    expect(done.log.some((e) => e.agent === "Ember" && e.kind === "error")).toBe(true);
    const posts = await (await getDb()).select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id));
    expect(posts[0].resourceId).toBeTruthy();
  }, 120000);

  it("makes posts only when ads are turned off", async () => {
    await setSetting("cmo", { freeImages: false, maxAdsPerMission: 0 });
    const m = await createMission("Posts only");
    await drive(m.id);
    expect((await load(m.id)).plan!.ads).toEqual([]);
    expect(await adsOf(m.id)).toHaveLength(0);
  }, 120000);

  it("stops with a clear reason when another company's website cannot be read, and leaves no empty brand behind", async () => {
    const db = await getDb();
    const count = (await db.select().from(schema.adProjects)).length;
    const m = await createMission("Promote nosuchsite-acme-test.com this week");
    await drive(m.id);
    expect(await load(m.id)).toMatchObject({ status: "failed", error: expect.stringContaining("could not read nosuchsite-acme-test.com") });
    expect((await db.select().from(schema.adProjects)).length).toBe(count);
  }, 120000);

  it("shares one memory: the team sees Ember's research and ad lessons", async () => {
    const db = await getDb();
    const [p] = await db.select().from(schema.adProjects).orderBy(desc(schema.adProjects.updatedAt)).limit(1);
    await waitForAdJob(p.id);
    await db.update(schema.adProjects).set({ learnings: [{ kind: "winner", summary: "Droppers beat faces", at: new Date().toISOString() }] as never }).where(eq(schema.adProjects.id, p.id));
    const context = await companyContext(p.id);
    expect(context).toContain("Rival Serum");
    expect(context).toContain("WINNER: Droppers beat faces");
  });

  it("works for another company under that company's name, and never posts it on the owner's accounts", async () => {
    const db = await getDb();
    await setSetting("voice", { business: "SECRET-OWNER-VOICE" });
    await setSetting("cmo.learnings", ["OWNER-LESSON"]);
    await setSetting("cmo", { freeImages: false, publishMode: "auto", maxAdsPerMission: 2 });
    const from = prompts.length;
    const m = await createMission("Make something for Acme Glow");
    await drive(m.id);
    const done = await load(m.id);
    expect(done.plan!.brand).toMatchObject({ name: "Acme Glow", own: false });
    const asked = prompts.slice(from).filter((p) => /Chief Marketing|Copywriter|Reviewer|ad creative/.test(p.system));
    expect(asked.length).toBeGreaterThan(3);
    for (const p of asked) {
      expect(p.system).not.toMatch(/plinkmind/i);
      expect(typeof p.user === "string" ? p.user : JSON.stringify((p.user as { type: string }[]).filter((x) => x.type === "text"))).not.toMatch(/SECRET-OWNER-VOICE|OWNER-LESSON|Glamify|plinkmind\.world/);
    }
    const video = (await adsOf(m.id)).find((a) => a.format === "video")!;
    const [vp] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, video.videoProjectId!));
    expect(vp.plan!.brand).toMatchObject({ name: "Acme Glow", own: false });

    const [post] = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id));
    const out = await publish(done, post, { forceAuto: true });
    expect(out).toMatchObject({ status: "sent_manual", results: {} });
    await setSetting("voice", {});
    await setSetting("cmo.learnings", []);
  }, 180000);

  it("knows which company a goal is for", async () => {
    const db = await getDb();
    const brand = (name: string) => ({ name, url: "", oneLiner: "", products: [], audience: "", tone: [], valueProps: [], proofPoints: [], offers: [], avoid: [], palette: { primary: "#112233", ink: "#000000" } });
    const add = async (name: string, url: string, b: unknown, at: number) => (await db.insert(schema.adProjects).values({ name, url, brand: b as never, createdAt: new Date(Date.now() + at) }).returning())[0];
    const own = await add("Plinkmind", "plinkmind.tech", brand("Plinkmind"), 1000);
    const bakery = await add("Sharma Bakery", "sharmabakery.in", brand("Sharma Bakery"), 2000);
    const failed = await add("broken.in", "broken.in", null, 3000);
    const pick = async (goal: string, adProjectId: string | null = null) => (await chooseBrand({ goal, adProjectId })).project?.id;
    // The website added last, unless it could not be read.
    expect(await pick("Make two reels")).toBe(bakery.id);
    expect(await pick("Grow plinkmind's reach")).toBe(own.id);
    expect(await pick("Ads for www.plinkmind.tech please")).toBe(own.id);
    expect(await pick("Sharma Bakery ke liye reel banao")).toBe(bakery.id);
    expect(await pick("Make two reels", own.id)).toBe(own.id);
    // Older goals, which name no brand, stay with the owner's own company.
    expect(await companyContext(null)).toContain("plinkmind");
    for (const p of [own, bakery, failed]) await db.delete(schema.adProjects).where(eq(schema.adProjects.id, p.id));
  });

  it("finds a website in a goal, and not file names or email addresses", () => {
    expect(siteInGoal("Promote plinkmind.tech this week")).toBe("plinkmind.tech");
    expect(siteInGoal("Use https://www.acme.in/shop for this")).toBe("https://www.acme.in/shop");
    expect(siteInGoal("Use photo.png and write to me@acme.com")).toBeNull();
    expect(siteInGoal("Make 3 reels. Make them fun")).toBeNull();
  });

  it("treats a used-up daily allowance as a wait, not a failure", () => {
    expect(isDailyLimit(new LlmError("LIMIT", "used up"))).toBe(true);
    expect(isDailyLimit(new Error("The AI provider's daily free limit is used up."))).toBe(true);
    expect(isDailyLimit(new Error("The picture could not be drawn"))).toBe(false);
  });
});

describe("better agent instructions", () => {
  it("reach agents nobody edited, and leave edited ones alone", async () => {
    const db = await getDb();
    const strategy = DEFAULT_AGENTS.find((a) => a.id === "strategy")!;
    const old = strategy.systemPrompt.split("\n\nHow a top strategist works")[0];
    expect(old).not.toBe(strategy.systemPrompt);
    await db.update(schema.agents).set({ systemPrompt: old }).where(eq(schema.agents.id, "strategy"));
    await db.update(schema.agents).set({ systemPrompt: "My own words" }).where(eq(schema.agents.id, "social"));
    await seedDatabase(db as never, OWNER);
    const rows = new Map((await db.select().from(schema.agents)).map((a) => [a.id, a.systemPrompt]));
    expect(rows.get("strategy")).toBe(strategy.systemPrompt);
    expect(rows.get("social")).toBe("My own words");
  });
});
