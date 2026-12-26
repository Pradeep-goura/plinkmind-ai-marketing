import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { createProject, waitForAdJob } from "@/ads/projects";
import { getProject } from "@/ads/generate";
import { roboticPhrases } from "@/ai/human";
import { reviewerCheck } from "@/cmo/agents";
import { latestProfile } from "@/cmo/weekly/profile";
import { abOutcome, tidyTest } from "@/market/ab";
import { analyseNew, startAnalysis } from "@/market/analyse";
import { answerChecks, blockedByRobots } from "@/market/answers";
import { instagramInHits, instagramLinks } from "@/market/competitors";
import { flowOf } from "@/market/flow";
import { searchKind, webSearch } from "@/market/search";
import { dueReports, keepRealLeads, reportDue } from "@/market/weekly";
import type { AdResearch, CmoPlan } from "@/db/schema";
import { signInOwner } from "./helpers/session";
import { setupStub } from "./helpers/setup";

let llm: Awaited<ReturnType<typeof setupStub>>;
let web: Server;
let port = 0;
const prompts: { system: string; user: string }[] = [];
const searches: { path: string; query: string }[] = [];
const state = { tavilyDown: false, analysisFails: false };

const BRAND = `<html><head><title>Acme Glow</title><meta property="og:site_name" content="Acme Glow"></head><body><h1>Vitamin C serum</h1><p>${"Our serum brightens dull skin and works in the morning. ".repeat(12)}</p><a href="https://www.instagram.com/acmeglow/">Instagram</a></body></html>`;
const RIVAL = `<html><head><title>Rival Serum</title></head><body><h1>Rival Serum</h1><p>Free skin quiz and 200 reviews.</p><a href="https://instagram.com/rivalserum?hl=en">us</a><a href="https://www.instagram.com/p/ABC/">post</a></body></html>`;

function brain(req: { messages: { role: string; content: string }[] }) {
  const system = req.messages[0].content;
  const user = req.messages.at(-1)!.content;
  prompts.push({ system, user });
  const reply = (v: unknown) => ({ content: JSON.stringify(v) });
  if (system.includes("brand strategist")) return reply({ name: "Acme Glow", oneLiner: "A vitamin C serum.", products: ["Serum"], audience: "Adults", tone: ["warm"], valueProps: ["Bright skin"], proofPoints: [], offers: [], avoid: [] });
  if (system.includes("direct competitors")) return reply({ competitors: [{ name: "Rival Serum", url: `http://localhost:${port}/rival` }, { name: "Wrong Address", url: `http://localhost:${port}/rival` }, { name: "Gone Co", url: "http://localhost:1/" }] });
  if (system.includes("performance-marketing strategist")) return reply({ personas: [{ name: "Busy people", summary: "s", pains: [], desires: [], objections: [], hooks: [] }], angles: [{ name: "Speed", why: "w" }], gaps: ["Nobody shows the routine"] });
  if (system.includes("senior marketing analyst")) {
    if (state.analysisFails) return reply({});
    return reply({
      market: { summary: "People want simple care.", buyers: "Adults", trends: ["Short routines"] },
      competitors: [{ name: "rival serum", summary: "A serum shop.", strengths: ["Has a skin quiz"], weaknesses: ["No prices"], learn: "Offer a quiz" }],
      swot: { strengths: ["Clear product"], weaknesses: ["No reviews"], opportunities: ["Quizzes"], threats: ["Many sellers"] },
      marketing: { doingWell: ["Simple message"], lacking: [{ what: "Reviews", who: "Rival Serum", fix: "Ask ten buyers" }], fixFirst: "Collect reviews" },
      campaigns: [],
      position: "For busy adults, one serum.",
      buyerQueries: ["best vitamin c serum", "serum for dull skin"],
      leadQueries: ["skin clinics near me", "beauty salons"],
    });
  }
  if (system.includes("business analyst preparing")) return reply({ valueProposition: "Brighter skin", positioning: "p", products: [], pricing: [], icps: [], voice: {}, funnelGaps: [] });
  if (system.includes("SEO copywriter")) return reply({ title: "Acme Glow vitamin C serum", description: "d", h1: "h", answer: "a", faq: [] });
  if (system.includes("qualify sales leads")) return reply({ leads: [{ name: "Skin Clinic", url: "https://clinic.test/home", why: "Sells skin care", opener: "Hello" }, { name: "Invented", url: "https://invented.test", why: "x", opener: "x" }] });
  if (system.includes("Analyst on a small")) return reply({ summary: "A quiet week.", next: "Collect reviews." });
  if (system.includes("strict")) return reply({ verdict: "approve", score: 8, notes: [], virality: { score: 5, why: "Useful to one group", boost: "Name them" } });
  return reply({});
}

beforeAll(async () => {
  process.env.PM_TEST_ALLOW_LOCAL_FETCH = "1";
  llm = await setupStub();
  await signInOwner();
  llm.state.brain = brain as never;
  web = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (status: number, v: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
      if (req.url === "/tavily/search" || req.url === "/firecrawl/search") {
        const { query } = JSON.parse(Buffer.concat(chunks).toString());
        searches.push({ path: req.url, query });
        if (req.url.startsWith("/tavily") && state.tavilyDown) return json(432, { error: "limit" });
        const hits = [{ title: "Skin Clinic", url: "https://clinic.test/", text: "A clinic" }, { title: "Rival", url: `http://localhost:${port}/rival`, text: "Rival" }, ...(query === "best vitamin c serum" ? [{ title: "Acme", url: `http://127.0.0.1:${port}/`, text: "Acme" }] : [])];
        return json(200, req.url.startsWith("/tavily") ? { results: hits.map((h) => ({ title: h.title, url: h.url, content: h.text })) } : { data: { web: hits.map((h) => ({ title: h.title, url: h.url, description: h.text })) } });
      }
      if (req.url === "/" || req.url === "/rival") { res.writeHead(200, { "content-type": "text/html" }); return res.end(req.url === "/" ? BRAND : RIVAL); }
      json(404, {});
    });
  });
  await new Promise<void>((r) => web.listen(0, r));
  port = (web.address() as { port: number }).port;
  Object.assign(process.env, { TAVILY_BASE_URL: `http://127.0.0.1:${port}/tavily`, FIRECRAWL_BASE_URL: `http://127.0.0.1:${port}/firecrawl` });
});
afterAll(async () => {
  for (const k of ["PM_TEST_ALLOW_LOCAL_FETCH", "TAVILY_BASE_URL", "FIRECRAWL_BASE_URL", "TAVILY_API_KEY", "FIRECRAWL_API_KEY"]) delete process.env[k];
  web.close();
  await llm.close();
});

describe("from one website link", () => {
  it("finds, opens and compares competitors, finds Instagram accounts, and says what is missing without a search key", async () => {
    const p = await createProject(`http://127.0.0.1:${port}/`, [], undefined, analyseNew);
    await waitForAdJob(p.id);
    const done = await getProject(p.id);
    expect(done.status).toBe("ready");
    const r = done.research!;
    expect(r.full).toBe(true);
    expect(r.competitors.map((c) => [c.name, c.checked])).toEqual([["Rival Serum", true], ["Wrong Address", false], ["Gone Co", false]]);
    expect(r.competitors[0]).toMatchObject({ strengths: ["Has a skin quiz"], learn: "Offer a quiz", instagram: "rivalserum" });
    expect(r.marketing?.fixFirst).toBe("Collect reviews");
    expect(r.notes.join(" ")).toContain("Firecrawl");
    expect(done.instagram).toMatchObject({ own: "acmeglow", references: ["rivalserum"] });
    expect(done.market?.visibility).toEqual([]);
    expect(done.market?.leads?.note).toContain("search");
    expect(done.log.map((l) => l.text).join(" ")).toContain("were not studied");
    expect((await latestProfile(p.id))?.seo.answers?.length).toBe(10);
    // The rival's page text reaches the analyst, marked as read from its website.
    expect(prompts.find((x) => x.system.includes("senior marketing analyst"))!.user).toContain("Free skin quiz");
  });

  it("measures visibility and keeps only real leads with live search, and never replaces what the owner typed", async () => {
    process.env.TAVILY_API_KEY = "t";
    const p = await createProject(`http://127.0.0.1:${port}/`, ["Rival Serum"], { own: "mine", references: ["teacher"] }, analyseNew);
    await waitForAdJob(p.id);
    const done = await getProject(p.id);
    expect(done.instagram).toMatchObject({ own: "mine", references: ["teacher"] });
    expect(done.competitorNames).toEqual(["Rival Serum"]);
    expect(done.market!.visibility.at(-1)).toMatchObject({ asked: 2, seen: 1 });
    expect(done.market!.leads!.note).toBeUndefined();
    expect(done.market!.leads!.items.map((l) => l.url)).toEqual(["https://clinic.test/"]);
    const steps = flowOf(done, (await latestProfile(p.id))!, [], [], 0);
    expect(steps.map((s) => s.id)).toEqual(["market", "competitors", "swot", "marketing", "campaigns", "website", "plan", "calendar", "virality", "ab", "publish", "report", "leads"]);
    expect(steps.filter((s) => s.state === "done").map((s) => s.id)).toEqual(["market", "competitors", "swot", "marketing", "campaigns", "website", "leads"]);

    // A week later, with a goal behind it, the report is written once.
    const db = await getDb();
    await db.insert(schema.cmoMissions).values({ goal: "Sell more", adProjectId: p.id } as never);
    const soon = await dueReports(new Date());
    expect(soon).toBeGreaterThan(Date.now() + 6 * 86400000);
    const later = new Date(Date.now() + 8 * 86400000);
    let told = "";
    await dueReports(later, async (_, text) => void (told = text));
    const after = await getProject(p.id);
    expect(after.market!.reports).toHaveLength(1);
    expect(after.market!.visibility).toHaveLength(2);
    expect(told).toContain("Collect reviews.");
    await dueReports(later);
    expect((await getProject(p.id)).market!.reports).toHaveLength(1);
  });

  it("keeps the brand and the audiences when the comparison fails, and says so", async () => {
    state.analysisFails = true;
    const p = await createProject(`http://127.0.0.1:${port}/`, [], undefined, analyseNew);
    await waitForAdJob(p.id);
    const done = await getProject(p.id);
    expect(done.status).toBe("ready");
    expect(done.research).toMatchObject({ full: false, personas: [{ name: "Busy people" }] });
    expect(done.research!.notes.join(" ")).toContain("could not be finished");
    state.analysisFails = false;
    await startAnalysis(p.id);
    await waitForAdJob(p.id);
    expect((await getProject(p.id)).research!.full).toBe(true);
  });
});

describe("web search", () => {
  it("goes on with Firecrawl when Tavily is out of its allowance", async () => {
    Object.assign(process.env, { TAVILY_API_KEY: "t", FIRECRAWL_API_KEY: "f" });
    state.tavilyDown = true;
    searches.length = 0;
    expect((await webSearch("anything", 3))[0]).toEqual({ title: "Skin Clinic", url: "https://clinic.test/", content: "A clinic" });
    expect(searches.map((s) => s.path)).toEqual(["/tavily/search", "/firecrawl/search"]);
    state.tavilyDown = false;
    delete process.env.TAVILY_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    expect(await searchKind()).toBeNull();
    expect(await webSearch("anything")).toEqual([]);
  });
});

describe("checks made by code", () => {
  it("reads robots.txt groups the way crawlers do", () => {
    expect(blockedByRobots("User-agent: *\nDisallow: /", "PerplexityBot")).toBe(true);
    expect(blockedByRobots("User-agent: *\nDisallow: /\n\nUser-agent: PerplexityBot\nAllow: /", "PerplexityBot")).toBe(false);
    expect(blockedByRobots("User-agent: GPTBot\nUser-agent: PerplexityBot\nDisallow: / # no", "PerplexityBot")).toBe(true);
    expect(blockedByRobots("User-agent: *\nDisallow: /admin\nDisallow:", "Googlebot")).toBe(false);
    expect(blockedByRobots("", "Googlebot")).toBe(false);
  });

  it("finds what answer engines need", () => {
    const qa = ["How much is it?", "What do I get?", "How long does it take?"].map((q) => `<h2>${q}</h2><p>About two weeks.</p>`).join("");
    const good = `<html><head><script type="application/ld+json">{"@type":["Thing","Organization"],"sameAs":["https://x.test"]}</script></head><body>${qa}<h2>FAQ</h2><p>${"We finished 120 projects for 40 clients in 9 years. ".repeat(8)}</p></body></html>`;
    const failing = (html: string, robots = "") => answerChecks([{ url: "https://a.test/about", html } as never], robots).filter((c) => !c.ok).map((c) => c.label);
    expect(failing(good)).toEqual([]);
    expect(failing(good, "User-agent: *\nDisallow: /")).toEqual(["Search and AI crawlers may read the site"]);
    expect(failing(`<html><head><meta name="robots" content="nosnippet"></head><body><div id="root"></div></body></html>`)).toContain("Search results may show your text");
  });

  it("takes Instagram accounts only when they belong to the company", () => {
    expect(instagramLinks(`<a href="https://www.instagram.com/p/XYZ/">a</a><a href="https://instagram.com/acme.co/">b</a>`)).toEqual(["acme.co"]);
    expect(instagramInHits("Acme Co", [{ title: "Fans of things", url: "https://instagram.com/otherpage", content: "" }])).toBeNull();
    expect(instagramInHits("Acme Co", [{ title: "Acme Co (@acme.co)", url: "https://www.instagram.com/acme.co/", content: "" }])).toBe("acme.co");
  });

  it("drops leads that were not in the results, repeats, rivals and directories", () => {
    const hits = ["https://buyer.test/a", "https://www.linkedin.com/company/x", "https://rival.test"].map((url) => ({ title: "", url, content: "" }));
    const lead = (url: string) => ({ name: url, url, why: "", opener: "" });
    expect(keepRealLeads([lead("https://buyer.test"), lead("https://buyer.test/b"), lead("https://linkedin.com/company/x"), lead("https://rival.test"), lead("https://made-up.test")], hits, ["rival.test"]).map((l) => l.url)).toEqual(["https://buyer.test/a"]);
  });

  it("keeps an A/B test only as a real pair, and is careful about its answer", () => {
    const test = { question: "Which opening?", difference: "The first line" };
    expect(tidyTest([{ format: "image", test: "A" as const }, { format: "reel", test: "B" as const }], test)).toEqual({ posts: [{ format: "image" }, { format: "reel" }], abTest: null });
    const plan = { abTest: test, posts: [{ ref: "P1", test: "A" }, { ref: "P2", test: "B" }] } as unknown as CmoPlan;
    const post = (ref: string, reach?: number, likes = 0) => ({ ref, title: ref, metrics: reach ? ({ reach, likes } as never) : null });
    expect(abOutcome({ ...plan, abTest: null }, [])).toBeNull();
    expect(abOutcome(plan, [post("P1", 900, 90), post("P2")])!.winner).toBeNull();
    expect(abOutcome(plan, [post("P1", 90, 40), post("P2", 90, 1)])!.text).toContain("Too few");
    expect(abOutcome(plan, [post("P1", 1000, 50), post("P2", 1000, 48)])!.text).toContain("No clear difference");
    expect(abOutcome(plan, [post("P1", 1000, 20), post("P2", 1000, 60)])).toMatchObject({ winner: "B" });
  });

  it("reports only for brands somebody works on", () => {
    const now = new Date("2026-12-26T10:00:00Z");
    const research = { full: true, at: "2026-12-20T10:00:00Z" } as AdResearch;
    expect(reportDue({ brand: {} as never, market: null, research }, null, now)).toBeNull();
    expect(reportDue({ brand: {} as never, market: null, research }, new Date("2026-10-01"), now)).toBeNull();
    expect(reportDue({ brand: {} as never, market: null, research }, now, now)).toBe(+new Date("2026-12-27T10:00:00Z"));
  });

  it("sends a machine-sounding post back even when the AI reviewer approves it", async () => {
    expect(roboticPhrases("We repair pumps on site in two hours.")).toEqual([]);
    const post = { title: "t", format: "image", channels: ["instagram"], brief: "b" };
    const draft = (caption: string) => ({ caption, hashtags: [], onImageText: "", linkedinText: "", imagePrompt: "", slides: [], article: null }) as never;
    const bad = await reviewerCheck({ post, draft: draft("In today's fast-paced world, unlock the power of XR.") });
    expect(bad.verdict).toBe("revise");
    expect(bad.notes.at(-1)).toContain("unlock the power");
  });
});

describe("the calendar", () => {
  it("shows the CMO's posts and Ember's ads with their type", async () => {
    const db = await getDb();
    const [p] = await db.select().from(schema.adProjects);
    const [m] = await db.insert(schema.cmoMissions).values({ goal: "Calendar", adProjectId: p.id } as never).returning();
    const at = new Date();
    await db.insert(schema.cmoPosts).values([{ missionId: m.id, ref: "P1", title: "A reel", format: "reel", channels: ["instagram"], status: "scheduled", scheduledAt: at }, { missionId: m.id, ref: "P2", title: "Skipped", format: "image", channels: ["instagram"], status: "skipped", scheduledAt: at }] as never);
    const [picture, portrait] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    await db.update(schema.adProjects).set({ creators: [{ id: "c1", name: "Maya", portraitResourceId: portrait }] as never }).where(eq(schema.adProjects.id, p.id));
    await db.insert(schema.ads).values([{ projectId: p.id, hook: "Glow", format: "meme", resourceId: picture }, { projectId: p.id, hook: "Talk", format: "creator_video", creatorId: "c1", resourceId: picture }] as never);
    const { GET } = await import("@/app/api/calendar/route");
    const { ownerRequest } = await import("./helpers/session");
    const res = await GET(ownerRequest(`http://localhost/api/calendar?month=${at.toISOString().slice(0, 7)}`), { params: Promise.resolve({}) } as never);
    const { dated } = (await res.json()) as { dated: { title: string; contentType: string; href?: string; face?: string; picture?: string }[] };
    expect(dated.map((d) => [d.title, d.contentType])).toEqual(expect.arrayContaining([["A reel", "reel"], ["Glow", "ad: meme"]]));
    // A picture ad shows itself; a video ad shows the creator who presents it.
    expect(dated.find((d) => d.title === "Glow")!.picture).toContain(picture);
    expect(dated.find((d) => d.title === "Talk")).toMatchObject({ face: "Maya", picture: `/api/resources/${portrait}/file` });
    expect(dated.some((d) => d.title === "Skipped")).toBe(false);
    await db.delete(schema.cmoMissions).where(eq(schema.cmoMissions.id, m.id));
  });
});
