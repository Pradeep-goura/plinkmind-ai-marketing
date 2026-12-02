import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { setSetting } from "@/lib/settings";
import { fitChannels } from "@/cmo/agents";
import { devtoTags } from "@/cmo/blog";
import { approvePlan, createMission, stepMission } from "@/cmo/engine";
import { setupStub } from "./helpers/setup";
import { DEVTO_KEY, GH_TOKEN, LI_TOKEN, META_TOKEN, startStubSocial, WA_TOKEN } from "./helpers/stub-social.mjs";

let llm: Awaited<ReturnType<typeof setupStub>>;
let social: Awaited<ReturnType<typeof startStubSocial>>;

const ARTICLE_BODY = `## Why training in VR sticks\n\n${"Practice in a safe copy of the real workplace lets people repeat hard tasks until they are easy. ".repeat(12)}\n\n## How to start\n\nPick one task, film it, and build it as a short scenario. Visit plinkmind.world to see examples.`;

function brain(req: { messages: { role: string; content: string }[] }) {
  const system = req.messages[0].content;
  const user = req.messages.at(-1)!.content;
  const reply = (v: unknown) => ({ content: JSON.stringify(v) });
  if (system.includes("Chief Marketing Officer")) {
    return reply({
      summary: "Teach, then show.", objective: "Reach", audience: "Training managers", pillars: ["Teach"], kpis: ["Saves"], needs: [],
      posts: [
        { title: "5 signs your training is forgotten", format: "Carousel", channels: ["instagram", "linkedin"], day: 0, time: "09:00", pillar: "Teach", brief: "List the signs." },
        { title: "Good morning from the lab", format: "Instagram story", channels: ["instagram", "linkedin"], day: 0, time: "08:00", pillar: "Behind the scenes", brief: "A morning story." },
        { title: "How to start VR training", format: "SEO blog article", channels: ["Instagram", "dev.to", "GitHub Pages", "LinkedIn"], day: 1, time: "11:00", pillar: "Teach", brief: "A how-to article." },
      ],
    });
  }
  if (system.includes("You are the Copywriter")) {
    const base = { caption: "Save this for later.", linkedinText: "Most training is forgotten in a week.", hashtags: ["VRtraining", "XR"], onImageText: "Is your training forgotten?", imagePrompt: "A trainee in a headset", stockQuery: "vr training" };
    if (user.includes('"format":"carousel"')) return reply({ ...base, slides: [{ heading: "5 signs your training is forgotten", body: "" }, { heading: "1. Repeat mistakes", body: "The same errors keep coming back." }, { heading: "Fix it with practice", body: "Visit plinkmind.world" }] });
    if (user.includes('"format":"article"')) return reply({ ...base, onImageText: "Start VR training in 4 steps", article: { title: "How to Start VR Training: A Practical Guide", description: "A short, practical guide to starting VR training at work.", body: ARTICLE_BODY, tags: ["VR Training", "#XR", "e-learning", "AR", "extra"] } });
    return reply({ ...base, onImageText: "Good morning from the lab ☀️" });
  }
  if (system.includes("You are the Reviewer")) return reply({ verdict: "approve", score: 9, notes: [] });
  return reply({});
}

async function rows(missionId: string) {
  const db = await getDb();
  return (await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, missionId))).sort((a, b) => a.ref.localeCompare(b.ref));
}

async function runAll(missionId: string, now: Date) {
  for (let i = 0, tries = 0; i < 20 && tries < 3000; tries++) {
    if (await stepMission(missionId, now)) i++;
    else {
      const db = await getDb();
      const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
      if (!["planning", "producing"].includes(m.status)) return;
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

beforeAll(async () => {
  llm = await setupStub();
  llm.state.brain = brain;
  social = await startStubSocial();
  Object.assign(process.env, {
    AI_HORDE_URL: `${social.url}/horde`, HORDE_POLL_MS: "5", SOCIAL_POLL_MS: "5", PUBLIC_BASE_URL: "https://public.test",
    WHATSAPP_TOKEN: WA_TOKEN, WHATSAPP_PHONE_NUMBER_ID: "123456", WHATSAPP_OWNER_PHONE: "+91 98765 43210", WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_GRAPH_URL: social.url,
    META_ACCESS_TOKEN: META_TOKEN, META_GRAPH_URL: social.url, LINKEDIN_TOKEN: LI_TOKEN, LINKEDIN_AUTHOR: "urn:li:organization:42", LINKEDIN_BASE_URL: social.url,
    DEVTO_API_KEY: DEVTO_KEY, DEVTO_BASE_URL: `${social.url}/devto`, BLOG_GITHUB_TOKEN: GH_TOKEN, BLOG_REPO: "plinkmind/plinkmind.github.io", GITHUB_API_URL: `${social.url}/github`,
  });
  await setSetting("meta", { instagramUserId: "1789" });
});

afterAll(async () => {
  await llm.close();
  await social.close();
});

describe("formats and channels", () => {
  it("sends each format only where it fits", () => {
    expect(fitChannels("article", ["instagram"], ["instagram", "linkedin", "devto", "blog"])).toEqual(["devto", "blog", "linkedin"]);
    expect(fitChannels("story", ["linkedin", "instagram"], ["instagram", "linkedin"])).toEqual(["instagram"]);
    expect(fitChannels("article", [], ["instagram", "linkedin"])).toEqual(["linkedin"]);
    expect(fitChannels("story", [], ["linkedin"])).toEqual([]);
    expect(devtoTags(["VR Training", "#XR", "e-learning", "AR", "extra"])).toEqual(["vrtraining", "xr", "elearning", "ar"]);
  });
});

describe("carousels, stories and SEO articles, posted by themselves", () => {
  it("plans, produces and publishes each to the right place", async () => {
    await setSetting("cmo", { channels: ["instagram", "linkedin", "devto", "blog"], publishMode: "auto", autonomy: "approve_plan", autoFootage: false });
    const m = await createMission("Teach training managers why VR training sticks");
    await stepMission(m.id);
    let posts = await rows(m.id);
    expect(posts.map((p) => [p.format, p.channels])).toEqual([
      ["carousel", ["instagram", "linkedin"]],
      ["story", ["instagram"]],
      ["article", ["devto", "blog", "linkedin"]],
    ]);
    const start = new Date();
    await approvePlan(m.id, start);
    await runAll(m.id, start);
    posts = await rows(m.id);
    expect(posts.map((p) => p.status)).toEqual(["scheduled", "scheduled", "scheduled"]);
    expect(posts[0].extraResourceIds).toHaveLength(2);
    expect(posts[2].article).toMatchObject({ title: "How to Start VR Training: A Practical Guide", slug: "how-to-start-vr-training-a-practical-guide" });
    // Publish everything: jump past every scheduled time.
    const later = new Date(Date.now() + 3 * 86400000);
    for (let i = 0; i < 6; i++) await stepMission(m.id, later);
    posts = await rows(m.id);
    expect(posts.map((p) => p.status)).toEqual(["published", "published", "published"]);

    const ig = social.requests.filter((r) => r.path.endsWith("/1789/media"));
    const items = ig.filter((r) => r.body.is_carousel_item === "true");
    expect(items).toHaveLength(3);
    const parent = ig.find((r) => r.body.media_type === "CAROUSEL")!;
    expect(parent.body.children.split(",")).toHaveLength(3);
    expect(parent.body.caption).toMatch(/Save this for later/);
    const story = ig.find((r) => r.body.media_type === "STORIES")!;
    expect(story.body.image_url).toMatch(/^https:\/\/public\.test\/api\/public\/media\//);
    expect(story.body.caption).toBeUndefined();

    const liPosts = social.requests.filter((r) => r.path === "/rest/posts");
    expect(liPosts[0].body.content.multiImage.images).toHaveLength(3);
    const announce = liPosts.find((r) => r.body.content.media)!;
    expect(announce.body.commentary).toContain("https://plinkmind.github.io/2");

    const files = [...social.state.ghFiles.keys()];
    expect(files.some((f) => /^assets\/img\/\d{4}-\d{2}-\d{2}-how-to-start-vr-training-a-practical-guide\.jpg$/.test(f))).toBe(true);
    const postFile = files.find((f) => f.startsWith("_posts/"))!;
    const md = social.state.ghFiles.get(postFile)!.content.toString();
    expect(md).toMatch(/^---\nlayout: post\ntitle: "How to Start VR Training: A Practical Guide"/);
    expect(md).toContain("## How to start");
    expect(social.state.ghFiles.get(postFile)!.branch).toBe("main");

    const devto = social.requests.find((r) => r.path === "/devto/articles")!;
    expect(devto.body.article).toMatchObject({ published: true, tags: ["vrtraining", "xr", "elearning", "ar"] });
    expect(devto.body.article.canonical_url).toBe(posts[2].results.blog!.url);
    expect(devto.body.article.main_image).toMatch(/^https:\/\/plinkmind\.github\.io\/assets\/img\//);
    expect(posts[2].results.devto!.url).toMatch(/^https:\/\/dev\.to\/plinkmind\//);
  });

  it("in WhatsApp mode sends every carousel slide to the owner, while articles still go to the blog and dev.to", async () => {
    await setSetting("cmo", { channels: ["instagram", "linkedin", "devto", "blog"], publishMode: "whatsapp", autonomy: "full", autoFootage: false });
    const before = social.requests.filter((r) => r.path.endsWith("/123456/messages")).length;
    const devtoBefore = social.requests.filter((r) => r.path === "/devto/articles").length;
    const m = await createMission("Teach training managers again");
    await runAll(m.id, new Date());
    const later = new Date(Date.now() + 3 * 86400000);
    for (let i = 0; i < 6; i++) await stepMission(m.id, later);
    const posts = await rows(m.id);
    expect(posts.map((p) => p.status)).toEqual(["sent_manual", "sent_manual", "published"]);
    const sent = social.requests.filter((r) => r.path.endsWith("/123456/messages")).slice(before).map((r) => r.body);
    const docs = sent.filter((b) => b.type === "image" || b.type === "document" || b.type === "video");
    expect(docs.some((b) => /slide 1 of 3/.test(b.image?.caption ?? b.document?.caption ?? ""))).toBe(true);
    expect(docs.some((b) => /Slide 3 of 3/.test(b.image?.caption ?? b.document?.caption ?? ""))).toBe(true);
    expect(docs.some((b) => /post it as a story/.test(b.image?.caption ?? b.document?.caption ?? ""))).toBe(true);
    expect(sent.some((b) => b.type === "text" && /LinkedIn text[\s\S]*plinkmind\.github\.io/.test(b.text.body))).toBe(true);
    expect(social.requests.filter((r) => r.path === "/devto/articles").length).toBe(devtoBefore + 1);
  });
});
