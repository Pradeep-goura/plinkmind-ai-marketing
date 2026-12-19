// The weekly campaign: business profile, scored ideas, one plan a week, and nothing made before the owner approves.
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { createProject, waitForAdJob } from "@/ads/projects";
import { setSetting } from "@/lib/settings";
import { approvePlan, changeIdea, changePlan, createMission, drive, rejectWeek, setMissionState, stepMission } from "@/cmo/engine";
import { NO_EVIDENCE_CONFIDENCE, openOpportunities, scoreOf } from "@/cmo/weekly/opportunities";
import { latestProfile } from "@/cmo/weekly/profile";
import { funnelFacts, priceOnSite, readFonts, seoBaseline } from "@/cmo/weekly/seo";
import { autoBrands, setAuto, startDueWeeks, startWeek } from "@/cmo/weekly/start";
import { landingPage, trackedLink } from "@/cmo/weekly/utm";
import { firstOpenDay, fitDays, weekFor, weekIdOf } from "@/cmo/weekly/week";
import { setupStub } from "./helpers/setup";
import { startStubMeta } from "./helpers/stub-meta.mjs";

const IST = 330;
const TUESDAY = new Date("2026-12-15T06:00:00Z");

describe("weeks", () => {
  it("names ISO weeks, also around New Year", () => {
    expect(weekIdOf("2026-12-14")).toBe("2026-W51");
    expect(weekIdOf("2026-12-28")).toBe("2026-W53");
    expect(weekIdOf("2027-01-04")).toBe("2027-W01");
    expect(weekIdOf("2024-12-30")).toBe("2025-W01");
  });
  it("uses the posting time zone, and the next week on a weekend", () => {
    // Sunday evening in London is already Monday in India.
    expect(weekFor(new Date("2026-12-13T19:00:00Z"), IST)).toEqual({ weekStart: "2026-12-14", weekId: "2026-W51" });
    expect(weekFor(new Date("2026-12-18T06:00:00Z"), IST).weekStart).toBe("2026-12-14");
    expect(weekFor(new Date("2026-12-19T06:00:00Z"), IST).weekStart).toBe("2026-12-21");
  });
  it("moves posts off days that have passed and keeps them in the week", () => {
    expect(firstOpenDay("2026-12-14", TUESDAY, IST)).toBe(1);
    expect(firstOpenDay("2026-12-21", TUESDAY, IST)).toBe(0);
    expect(fitDays([{ day: 0 }, { day: 3 }, { day: 1 }, { day: 9 }], 5).map((p) => p.day)).toEqual([5, 6, 5, 6]);
  });
});

describe("tracked links", () => {
  it("names the channel, the campaign and the post, and keeps the page's own query", () => {
    const u = new URL(trackedLink("https://acme.test/buy?size=30", { channel: "linkedin", campaign: "2026-w51-price", ref: "P2", format: "carousel" }));
    expect(Object.fromEntries(u.searchParams)).toEqual({ size: "30", utm_source: "linkedin", utm_medium: "social", utm_campaign: "2026-w51-price", utm_content: "p2-carousel" });
  });
  it("never sends people to another website", () => {
    expect(landingPage("https://evil.test/x", "https://acme.test")).toBe("https://acme.test/");
    expect(landingPage("javascript:alert(1)", "https://acme.test")).toBe("https://acme.test/");
    expect(landingPage("/pricing", "acme.test")).toBe("https://acme.test/pricing");
    expect(landingPage("https://www.acme.test/a", "https://acme.test")).toBe("https://www.acme.test/a");
  });
});

describe("what is measured on the website", () => {
  const page = (body: string, head = "") => ({ url: "https://acme.test/", html: `<html><head>${head}</head><body>${body}</body></html>` });
  it("finds real SEO problems and leaves good pages alone", () => {
    const words = "word ".repeat(80);
    const good = page(`<h1>One</h1><img src="a.png" alt=""><p>${words}</p>`, `<title>Serum that stays fresh | Acme</title><meta name="description" content="A fresh serum."><link rel="canonical" href="https://acme.test/"><script type="application/ld+json">{"@type":"Organization"}</script>`);
    expect(seoBaseline([good], { robots: true, sitemap: true })).toMatchObject({ score: 100, issues: [] });
    const bad = seoBaseline([page(`<img src="a.png"><p>Hi</p>`, `<meta name="robots" content="noindex, follow">`)], { robots: false, sitemap: false });
    expect(bad.issues.map((i) => i.problem)).toEqual(expect.arrayContaining(["Hidden from Google (noindex)", "No page title", "No main heading (H1)", "Pictures without a text description", "No sitemap found"]));
    expect(bad.score).toBeLessThan(60);
  });
  it("sees how a visitor can buy or get in touch", () => {
    expect(funnelFacts([page(`From ₹4,999 <a href="https://wa.me/9100">Chat</a><form><input type="text"></form>`, `<script src="https://www.googletagmanager.com/gtag/js"></script>`)])).toMatchObject({ prices: true, whatsapp: true, form: true, checkout: false, analytics: ["Google Analytics or Tag Manager"] });
    expect(funnelFacts([page(`<p>Faster checkout for shops</p><a href="/book?x=1">Book a call</a>`)])).toMatchObject({ checkout: false, booking: true });
    expect(funnelFacts([page(`<button> Add to cart </button><a href="/bookshelf">Read</a>`)])).toMatchObject({ checkout: true, booking: false });
    expect(funnelFacts([page(`<form role="search"><input></form>`)]).form).toBe(false);
  });
  it("only accepts prices that are on the page", () => {
    expect(priceOnSite("₹4,999", "Plans from ₹ 4999 a month")).toBe(true);
    expect(priceOnSite("₹499", "Plans from ₹4,999")).toBe(false);
    expect(priceOnSite("$40", "Pay $400")).toBe(false);
    expect(priceOnSite("", "anything")).toBe(false);
  });
  it("reads the fonts a site uses, without the generic ones", () => {
    expect(readFonts(`a{font-family:"Space Grotesk", sans-serif} b{font-family:'Space Grotesk'} c{font-family:Inter,Arial} d{font-family:var(--x)} e{font-family:inherit}`)).toEqual(["Space Grotesk", "Inter"]);
  });
});

describe("scores", () => {
  it("are worked out by the app, and sooner money counts for more", () => {
    expect(scoreOf({ impact: 10, confidence: 10, ease: 10, daysToRevenue: 5 })).toBe(150);
    expect(scoreOf({ impact: 8, confidence: 5, ease: 5, daysToRevenue: 10 })).toBe(25);
    expect(scoreOf({ impact: 8, confidence: 5, ease: 5, daysToRevenue: 60 })).toBe(12);
  });
});

describe("a weekly campaign", () => {
  let llm: Awaited<ReturnType<typeof setupStub>>;
  let meta: Awaited<ReturnType<typeof startStubMeta>>;
  let projectId: string;
  const prompts: { system: string; user: string }[] = [];
  const asked = (words: string) => prompts.filter((p) => p.system.includes(words));
  const mission = async (id: string) => (await (await getDb()).select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, id)))[0];
  const week = async (id: string) => (await (await getDb()).select().from(schema.weeklyCampaigns).where(eq(schema.weeklyCampaigns.id, id)))[0];
  const postsOf = async (id: string) => (await getDb()).select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, id));

  function brain(req: { messages: { role: string; content: string }[] }) {
    const system = req.messages[0].content;
    prompts.push({ system, user: req.messages.at(-1)!.content });
    const reply = (v: unknown) => ({ content: JSON.stringify(v) });
    if (system.includes("business analyst")) {
      return reply({ valueProposition: "Brighter skin", positioning: "For busy people", products: ["Serum"], pricing: [{ tier: "Free shipping from", price: "$40" }, { tier: "Invented", price: "$99" }], icps: [{ name: "Busy professional", pains: "Dull skin" }], funnelGaps: [{ stage: "Action", gap: "No way to ask a question", fix: "Add a form" }] });
    }
    if (system.includes("growth analyst")) {
      return reply({ ideas: [
        { title: "Guess without proof", kind: "urgency", summary: "s", offer: "", impact: 10, confidence: 10, ease: 10, daysToRevenue: 3, evidence: ["E99"], score: 9999 },
        { title: "Answer the price question", kind: "high-intent hook", summary: "s", offer: "Free shade check", impact: "9/10", confidence: 8, ease: 9, daysToRevenue: "5 days", evidence: ["E1", "E2"] },
        { title: "Compare with Rival", kind: "comparison takedown", summary: "s", impact: 5, confidence: 6, ease: 6, daysToRevenue: 20, evidence: "E1" },
      ] });
    }
    if (system.includes("brand strategist")) return reply({ name: "Acme Glow", oneLiner: "A serum.", products: ["Serum"], audience: "Adults", tone: ["warm"], valueProps: ["Bright"] });
    if (system.includes("performance-marketing strategist")) return reply({ personas: [{ name: "P", pains: [], desires: [], objections: [], hooks: [] }], angles: [], gaps: ["Sensitive skin"] });
    if (system.includes("direct competitors")) return reply({ competitors: [{ name: "Rival" }] });
    if (system.includes("Chief Marketing Officer")) {
      return reply({ summary: "One week.", objective: "Sales", audience: "Adults", pillars: ["Proof"], kpis: ["Visits"], posts: [
        { title: "Monday post", format: "image", channels: ["instagram", "linkedin"], day: 0, time: "10:00", brief: "b", hook: "What does it cost?", angle: "Price", cta: "Book a check", landingUrl: "/about" },
        { title: "Friday post", format: "image", channels: ["linkedin"], day: 4, time: "10:00", brief: "b", hook: "h", angle: "a", cta: "c", landingUrl: "https://evil.test" },
      ], ads: [] });
    }
    if (system.includes("You are the Copywriter")) return reply({ caption: "Hello", linkedinText: "Hello there", hashtags: ["a"], onImageText: "Hi", imagePrompt: "x" });
    if (system.includes("You are the Reviewer")) return reply({ verdict: "approve", score: 8, notes: [] });
    return reply({});
  }

  beforeAll(async () => {
    llm = await setupStub();
    llm.state.brain = brain;
    meta = await startStubMeta();
    Object.assign(process.env, { PM_TEST_ALLOW_LOCAL_FETCH: "1", TAVILY_BASE_URL: `${meta.url}/tavily`, TAVILY_API_KEY: "tvly-test" });
    // Fully automatic, so the test shows that a weekly campaign waits for the owner all the same.
    await setSetting("cmo", { autonomy: "full", freeImages: false });
    projectId = (await createProject(`${meta.url}/`, [])).id;
    await waitForAdJob(projectId);
  });
  afterAll(async () => {
    await llm.close();
    await meta.close();
    for (const k of ["PM_TEST_ALLOW_LOCAL_FETCH", "TAVILY_BASE_URL", "TAVILY_API_KEY"]) delete process.env[k];
    for (const d of [process.env.STORAGE_DIR!, process.env.OUTPUT_DIR!]) await rm(d, { recursive: true, force: true }).catch(() => {});
  });

  let first: Awaited<ReturnType<typeof startWeek>>;

  it("studies the business, scores the ideas and stops at the approval, even in fully automatic mode", async () => {
    first = await startWeek(projectId, { now: new Date() });
    await drive(first.missionId);
    const m = await mission(first.missionId);
    expect(m.error).toBeNull();
    expect(m.status).toBe("awaiting_plan");
    expect((await week(first.campaign.id)).status).toBe("awaiting_approval");

    const profile = (await latestProfile(projectId))!;
    expect(profile.profile.pricing.map((p) => p.price)).toEqual(["$40"]);
    expect(profile.notes.join()).toContain("could not be found on the website");
    expect(profile.seo.pages.length).toBeGreaterThan(1);
    expect(profile.profile.icps[0].pains).toEqual(["Dull skin"]);

    const ideas = await openOpportunities(projectId);
    expect(ideas.map((i) => i.title)).toEqual(["Answer the price question", "Guess without proof", "Compare with Rival"]);
    expect(ideas[0]).toMatchObject({ kind: "high_intent", impact: 9, daysToRevenue: 5, score: 97.2 });
    expect(ideas[0].evidence).toHaveLength(2);
    // The AI's own score is ignored, and evidence that does not exist does not count.
    expect(ideas[1]).toMatchObject({ confidence: NO_EVIDENCE_CONFIDENCE, score: 60, evidence: [] });

    expect(m.goal).toContain("Answer the price question");
    const told = asked("Chief Marketing Officer").at(-1)!.user;
    expect(told).toContain("Free shade check");
    expect(told).toContain("one campaign for the week");

    const posts = await postsOf(m.id);
    expect(posts).toHaveLength(2);
    expect(posts.every((p) => p.status === "planned" && !p.resourceId)).toBe(true);
    expect(asked("You are the Copywriter")).toHaveLength(0);
    const p1 = posts.find((p) => p.ref === "P1")!;
    expect(p1.trackedLinks.instagram).toContain("/about?utm_source=instagram");
    expect(p1.trackedLinks.linkedin).toContain("utm_campaign=" + first.campaign.weekId.toLowerCase());
    expect(Object.values(posts.find((p) => p.ref === "P2")!.trackedLinks).join()).not.toContain("evil");

    const dir = path.join(process.env.OUTPUT_DIR!, "campaigns", first.campaign.weekId, "127.0.0.1");
    expect(JSON.parse(await readFile(path.join(dir, "weekly_campaign.json"), "utf8"))).toMatchObject({ week: first.campaign.weekId, status: "awaiting_approval", calendar: [{ hook: "What does it cost?" }, {}] });
    expect(JSON.parse(await readFile(path.join(dir, "business_profile.json"), "utf8")).seo.score).toBe(profile.seo.score);
  }, 60000);

  it("allows one campaign per week, also when two are started at once", async () => {
    const tries = await Promise.allSettled([startWeek(projectId), startWeek(projectId)]);
    expect(tries.map((t) => t.status)).toEqual(["rejected", "rejected"]);
    expect((tries[0] as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: "WEEK_TAKEN" });
    const all = await (await getDb()).select().from(schema.cmoMissions);
    expect(all).toHaveLength(1);
  });

  it("plans again with the owner's changes, and around another idea", async () => {
    await changePlan(first.missionId, "No discounts please");
    expect((await week(first.campaign.id)).status).toBe("planning");
    await drive(first.missionId);
    expect(asked("Chief Marketing Officer").at(-1)!.user).toContain("No discounts please");
    expect(asked("growth analyst")).toHaveLength(1);

    const other = (await openOpportunities(projectId)).find((i) => i.title === "Compare with Rival")!;
    await changeIdea(first.missionId, other.id);
    await drive(first.missionId);
    const m = await mission(first.missionId);
    expect(m).toMatchObject({ status: "awaiting_plan" });
    expect(m.goal).toContain("Compare with Rival");
    expect((await week(first.campaign.id)).opportunityId).toBe(other.id);
  }, 60000);

  it("makes nothing when a goal is pushed past the approval by another route", async () => {
    const db = await getDb();
    await db.update(schema.cmoMissions).set({ status: "failed" }).where(eq(schema.cmoMissions.id, first.missionId));
    await setMissionState(first.missionId, "resume");
    expect((await mission(first.missionId)).status).toBe("replanning");
    await db.update(schema.cmoMissions).set({ status: "producing" }).where(eq(schema.cmoMissions.id, first.missionId));
    await stepMission(first.missionId);
    expect((await mission(first.missionId)).status).toBe("awaiting_plan");
    expect(asked("You are the Copywriter")).toHaveLength(0);
  });

  it("makes the posts after approval, and each one still waits for the owner", async () => {
    await approvePlan(first.missionId);
    await drive(first.missionId);
    const w = await week(first.campaign.id);
    expect(w.status).toBe("approved");
    const posts = await postsOf(first.missionId);
    expect(posts.every((p) => p.status === "awaiting_approval" && p.resourceId)).toBe(true);
    expect(asked("You are the Copywriter")[0].user).toContain("What does it cost?");
    const end = new Date(`${w.weekStart}T00:00:00Z`).getTime() + 8 * 86400000;
    expect(posts.every((p) => p.scheduledAt!.getTime() < end)).toBe(true);
    await expect(changePlan(first.missionId, "Too late now")).rejects.toThrow(/only be changed while/);
  }, 90000);

  it("frees the week when a plan is rejected, and does not offer that idea again", async () => {
    await setMissionState(first.missionId, "stop");
    expect((await week(first.campaign.id)).status).toBe("stopped");
    const second = await startWeek(projectId);
    await drive(second.missionId);
    const idea = (await week(second.campaign.id)).opportunityId!;
    await rejectWeek(second.missionId, "Not for us");
    expect((await week(second.campaign.id)).status).toBe("rejected");
    expect((await mission(second.missionId)).status).toBe("stopped");
    expect((await openOpportunities(projectId)).some((o) => o.id === idea)).toBe(false);
    const third = await startWeek(projectId);
    await drive(third.missionId);
    expect(asked("Chief Marketing Officer").at(-1)!.user).toContain("reject: Not for us");
    await setMissionState(third.missionId, "stop");
  }, 60000);

  it("starts by itself on Monday morning, once, and only for chosen companies", async () => {
    const monday = (h: number) => new Date(Date.UTC(2027, 1, 1, h, 0) - IST * 60000);
    expect(await startDueWeeks(monday(10))).toEqual([]);
    await setAuto(projectId, true);
    await setAuto(projectId, true);
    expect(await autoBrands()).toEqual([projectId]);
    expect(await startDueWeeks(monday(8))).toEqual([]);
    const [id] = await startDueWeeks(monday(10));
    expect((await week(id)).weekId).toBe("2027-W05");
    // Stopping it on purpose does not bring it back a minute later.
    await setMissionState((await week(id)).missionId!, "stop");
    expect(await startDueWeeks(monday(11))).toEqual([]);
    expect(await startDueWeeks(new Date(monday(10).getTime() + 4 * 86400000))).toEqual([]);
    await setAuto(projectId, false);
  });

  it("leaves ordinary goals as they were", async () => {
    const m = await createMission("Ordinary goal", "app", projectId);
    await drive(m.id);
    const done = await mission(m.id);
    expect(done.status).toBe("running");
    expect(done.plan!.posts[0]).not.toHaveProperty("hook");
    expect((await postsOf(m.id)).every((p) => p.status === "scheduled" && Object.keys(p.trackedLinks).length === 0)).toBe(true);
  }, 90000);
});
