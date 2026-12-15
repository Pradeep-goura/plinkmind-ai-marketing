import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import JSZip from "jszip";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import { buildExportPack } from "@/ads/export";
import { runCommand } from "@/ads/command";
import { generateCreators, makePortrait, updateCreator } from "@/ads/creators";
import { generateAds, getProject, rerenderAd } from "@/ads/generate";
import { createProject, startGenerate, waitForAdJob } from "@/ads/projects";
import { renderStaticAd, storyVersion } from "@/ads/templates";
import { renderCreative } from "@/media/template-creative";
import { setupStub } from "./helpers/setup";
import { generateSceneImage } from "@/media/scene-image";
import { motionFilter, renderVideoFile } from "@/media/video";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { findFfmpeg } from "@/media/video";
import { startStubMeta } from "./helpers/stub-meta.mjs";

let llm: Awaited<ReturnType<typeof setupStub>>;
let site: Awaited<ReturnType<typeof startStubMeta>>;
const prompts: { system: string; user: string }[] = [];
let nextCommand: Record<string, unknown> = { action: "answer", reply: "Hello" };

function brain(req: { messages: { role: string; content: string }[] }) {
  const system = req.messages[0].content;
  const user = req.messages.at(-1)!.content;
  prompts.push({ system, user });
  const reply = (v: unknown) => ({ content: JSON.stringify(v) });
  if (system.includes("brand strategist")) return reply({ name: "Acme Glow", oneLiner: "A vitamin C serum.", products: ["Serum"], audience: "Adults", tone: ["warm"], valueProps: ["Brighter skin"] });
  if (system.includes("You are Ember")) return reply(nextCommand);
  if (system.includes("fictional on-camera presenters")) {
    const n = Number(/with (\d+) creator/.exec(user)?.[1] ?? 1);
    return reply({ creators: Array.from({ length: n }, (_, i) => ({ name: ["Maya", "Arjun", "Lena", "Omar"][i], persona: "Busy professional", look: `Woman in her early 30s number ${i}, shoulder-length black hair, navy blazer, bright kitchen`, style: "calm explainer", voice: "warm and direct" })) });
  }
  if (system.includes("ad creative strategist")) {
    const n = Number(/Write (\d+)/.exec(user)?.[1] ?? 2);
    const formats = /Use these formats only: ([a-z_, ]+)\./.exec(user)?.[1].split(", ") ?? ["static"];
    return reply({
      ads: Array.from({ length: n }, (_, i) => {
        const format = formats[i % formats.length];
        return {
          format,
          template: "bold",
          persona: "Busy professional",
          angle: "Routine",
          hook: `Creator hook ${i + 1}`,
          headline: "Two drops",
          primaryText: "Here is how the serum fits a busy morning.",
          cta: "SHOP_NOW",
          visual: { sub: "Morning routine" },
          imagePrompt: "holding the serum bottle by a window",
          scenes: [{ voiceover: "This is the serum I would show a friend.", onScreenText: "Two drops", visual: "Creator holds bottle", aiPrompt: "She holds the bottle up to the camera", durationSec: 3 }],
        };
      }),
    });
  }
  return reply({});
}

async function scanned() {
  const p = await createProject(`${site.url}/`, []);
  await waitForAdJob(p.id);
  return getProject(p.id);
}

const useImages = () => Object.assign(process.env, { IMAGE_PROVIDER: "openai-compatible", IMAGE_API_KEY: "img-key", IMAGE_MODEL: "img-model", IMAGE_BASE_URL: `${site.url}/images` });
const noImages = () => ["IMAGE_PROVIDER", "IMAGE_API_KEY", "IMAGE_MODEL", "IMAGE_BASE_URL"].forEach((k) => delete process.env[k]);

beforeAll(async () => {
  llm = await setupStub();
  llm.state.brain = brain;
  site = await startStubMeta();
  process.env.PM_TEST_ALLOW_LOCAL_FETCH = "1";
});

beforeEach(() => noImages());

afterAll(async () => {
  await llm.close();
  await site.close();
  delete process.env.PM_TEST_ALLOW_LOCAL_FETCH;
});

describe("agent activity feed", () => {
  it("records each real step of a scan, ending with a done line", async () => {
    const p = await scanned();
    const texts = p.log.map((l) => `${l.kind}: ${l.text}`);
    expect(texts[0]).toMatch(/^step: Opening http/);
    expect(texts.some((t) => /Read the homepage and 2 more page/.test(t))).toBe(true);
    expect(texts.some((t) => /Picked brand colors from the site's styles: #E4572E and #1B1B3A/.test(t))).toBe(true);
    expect(texts.at(-1)).toMatch(/^done: Brand profile ready: Acme Glow/);
  });

  it("logs failures in the feed", async () => {
    const p = await createProject(`${site.url}/redirect-loop`, []);
    await waitForAdJob(p.id);
    const done = await getProject(p.id);
    expect(done.log.at(-1)).toMatchObject({ kind: "error", text: expect.stringMatching(/redirects too many times/) });
  });
});

describe("command box", () => {
  it("turns an instruction into a generate job, and logs both sides of the chat", async () => {
    const p = await scanned();
    nextCommand = { action: "generate", reply: "Making 3 memes now.", count: 3, formats: ["meme", "not-a-format"], note: "keep it playful" };
    const out = await runCommand(p.id, "Make 3 memes, keep it playful");
    expect(out).toEqual({ action: "generate", reply: "Making 3 memes now." });
    await waitForAdJob(p.id);
    const db = await getDb();
    const ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    expect(ads).toHaveLength(3);
    expect(ads.every((a) => a.format === "meme")).toBe(true);
    expect(prompts.findLast((x) => x.system.includes("ad creative strategist"))!.user).toContain("keep it playful");
    const chat = (await getProject(p.id)).log.filter((l) => l.kind === "user" || l.kind === "agent").map((l) => l.text);
    expect(chat).toEqual(["Make 3 memes, keep it playful", "Making 3 memes now."]);
  });

  it("is told it cannot spend, and has no launch action", async () => {
    const p = await scanned();
    nextCommand = { action: "launch", reply: "Launched!" };
    const out = await runCommand(p.id, "Launch everything with 5000 a day");
    expect(out.action).toBe("answer");
    const asked = prompts.findLast((x) => x.system.includes("You are Ember"))!;
    expect(asked.system).toMatch(/You cannot launch ads, go live, change budgets or spend money/);
    const db = await getDb();
    expect(await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id))).toHaveLength(0);
  });

  it("explains instead of failing when an action is not possible", async () => {
    const p = await scanned();
    nextCommand = { action: "remix", reply: "Remixing.", text: "short" };
    const out = await runCommand(p.id, "remix that ad");
    expect(out).toEqual({ action: "answer", reply: expect.stringMatching(/Paste the competitor ad's text/) });
  });
});

describe("AI creators", () => {
  it("designs fictional creators with rules against real people and fake results", async () => {
    const p = await scanned();
    const made = await generateCreators(p.id, 2);
    expect(made.map((c) => c.name)).toEqual(["Maya", "Arjun"]);
    const asked = prompts.findLast((x) => x.system.includes("fictional on-camera presenters"))!.system;
    expect(asked).toMatch(/Never resemble, name or reference a real person/);
    expect(asked).toMatch(/Adults only/);
    await expect(generateCreators(p.id, 7)).rejects.toThrow(/up to 8 AI creators/);
  });

  it("makes creator videos with the creator's look in every clip prompt, labelled AI-generated", async () => {
    const p = await scanned();
    const [maya] = await generateCreators(p.id, 1);
    await generateAds(p.id, { count: 2, formats: ["creator_video"], useAiImages: false, creatorId: maya.id });
    const db = await getDb();
    const ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    expect(ads).toHaveLength(2);
    for (const ad of ads) {
      expect(ad).toMatchObject({ format: "creator_video", creatorId: maya.id });
      expect(ad.primaryText).toMatch(/The presenter in this ad is AI-generated\.$/);
      const [vp] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, ad.videoProjectId!));
      expect(vp.plan!.aiDisclosure).toBe(true);
      expect(vp.plan!.scenes[0].aiPrompt).toContain(maya.look);
      expect(vp.plan!.scenes[0].voiceover).toBe("This is the serum I would show a friend.");
    }
    const system = prompts.findLast((x) => x.system.includes("ad creative strategist"))!.system;
    expect(system).toMatch(/never claim personal results/);
  });

  it("refuses creator ads without a creator, and creator photos without an image provider", async () => {
    const p = await scanned();
    await expect(generateAds(p.id, { count: 1, formats: ["creator_video"], useAiImages: false })).rejects.toMatchObject({ code: "NO_CREATOR" });
    await generateCreators(p.id, 1);
    await expect(generateAds(p.id, { count: 1, formats: ["creator_photo"], useAiImages: false })).rejects.toMatchObject({ code: "IMAGE_NOT_CONFIGURED" });
  });

  it("draws creator photos once, labels them, and reuses the photo when the text is edited", async () => {
    useImages();
    const p = await scanned();
    const [maya] = await generateCreators(p.id, 1);
    const before = site.state.imagePrompts.length;
    await generateAds(p.id, { count: 1, formats: ["creator_photo"], useAiImages: false });
    expect(site.state.imagePrompts.length).toBe(before + 1);
    expect(site.state.imagePrompts.at(-1)).toContain(maya.look);
    const db = await getDb();
    const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    expect(ad.visual._bg).toBeTruthy();
    await db.update(schema.ads).set({ hook: "Edited hook" }).where(eq(schema.ads.id, ad.id));
    const redrawn = await rerenderAd(ad.id, false);
    expect(site.state.imagePrompts.length).toBe(before + 1);
    expect(redrawn.resourceId).not.toBe(ad.resourceId);
    await rerenderAd(ad.id, true);
    expect(site.state.imagePrompts.length).toBe(before + 2);
  });

  it("draws a portrait, and drops it when the look changes", async () => {
    useImages();
    const p = await scanned();
    const [maya] = await generateCreators(p.id, 1);
    const portrait = await makePortrait(p.id, maya.id);
    expect((await getProject(p.id)).creators[0].portraitResourceId).toBe(portrait);
    await updateCreator(p.id, maya.id, { name: "Maya R" });
    expect((await getProject(p.id)).creators[0].portraitResourceId).toBe(portrait);
    await updateCreator(p.id, maya.id, { look: "A different look entirely, man in his 40s" });
    expect((await getProject(p.id)).creators[0].portraitResourceId).toBeNull();
  });
});

describe("labels and sizes", () => {
  it("burns an AI-generated label into labelled ads and video frames", async () => {
    const base = { template: "bold" as const, hook: "Hook", headline: "Head", visual: {}, brandName: "Acme" };
    const plain = await renderStaticAd(base);
    const labelled = await renderStaticAd({ ...base, aiLabel: true });
    expect(Buffer.compare(plain, labelled)).not.toBe(0);
    // The label's white text adds strong contrast to the top right corner.
    const contrast = async (png: Buffer) => (await sharp(await sharp(png).extract({ left: 760, top: 42, width: 270, height: 56 }).toBuffer()).stats()).channels[0].stdev;
    expect(await contrast(labelled)).toBeGreaterThan((await contrast(plain)) + 30);
    const frame = await renderCreative({ width: 1080, height: 1920, heading: "x", badge: "AI-generated" });
    expect(Buffer.compare(frame, await renderCreative({ width: 1080, height: 1920, heading: "x" }))).not.toBe(0);
  });

  it("makes a 9:16 version for Reels, TikTok and Shorts", async () => {
    const feed = await renderStaticAd({ template: "notes", hook: "Hook", headline: "Head", visual: { items: "a\nb" }, brandName: "Acme" });
    expect(await sharp(await storyVersion(feed)).metadata()).toMatchObject({ width: 1080, height: 1920 });
  });
});

describe("export pack", () => {
  it("packs approved ads in feed and vertical sizes with captions, and notes AI creators", async () => {
    const p = await scanned();
    startGenerate(p.id, { count: 2, formats: ["static"], useAiImages: false });
    await waitForAdJob(p.id);
    const db = await getDb();
    await expect(buildExportPack(p.id)).rejects.toMatchObject({ code: "NOTHING_TO_EXPORT" });
    const ads = await db.select().from(schema.ads).where(eq(schema.ads.projectId, p.id));
    await db.update(schema.ads).set({ status: "approved", creatorId: "x" }).where(eq(schema.ads.id, ads[0].id));
    const pack = await buildExportPack(p.id);
    expect(pack.count).toBe(1);
    const zip = await JSZip.loadAsync(pack.buffer);
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
    expect(names).toEqual(["01-creator-hook-1/caption.txt", "01-creator-hook-1/feed-4x5.png", "01-creator-hook-1/vertical-9x16.png", "README.txt", "captions.csv"]);
    const vertical = await zip.file("01-creator-hook-1/vertical-9x16.png")!.async("nodebuffer");
    expect(await sharp(vertical).metadata()).toMatchObject({ width: 1080, height: 1920 });
    expect(await zip.file("captions.csv")!.async("string")).toMatch(/"Shop now".*"yes"/);
    expect(await zip.file("README.txt")!.async("string")).toMatch(/shows an AI creator/);
    const single = await buildExportPack(p.id, [ads[1].id]);
    expect(single.count).toBe(1);
  });
});

describe("motion video without any video service", () => {
  it("draws a scene picture with the image provider and puts it in the scene, replacing a clip", async () => {
    useImages();
    const db = await getDb();
    const plan = { objective: "", audience: "", concept: "", hook: "", scenes: [{ durationSec: 3, voiceover: "", onScreenText: "One", visual: "v", aiPrompt: "a", clipResourceId: "00000000-0000-0000-0000-000000000000" }, { durationSec: 3, voiceover: "", onScreenText: "Two", visual: "v", aiPrompt: "b" }], shotList: [], editingInstructions: "", musicSuggestion: "", socialCaption: "", callToAction: "", alternativeHooks: [], performanceMetrics: [] };
    const [vp] = await db.insert(schema.videoProjects).values({ title: "Motion", brief: "b", format: "vertical", status: "rendered", plan: plan as never }).returning();
    const { resourceId } = await generateSceneImage(vp.id, 0, "A surgeon practising on a training model");
    expect(site.state.imagePrompts.at(-1)).toMatch(/^A surgeon practising on a training model\. Photorealistic.*No text/);
    const [after] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, vp.id));
    expect(after.plan!.scenes[0]).toMatchObject({ imageResourceId: resourceId, clipResourceId: null });
    expect(after.plan!.scenes[1].imageResourceId).toBeUndefined();
    expect(after.status).toBe("planned");
    await expect(generateSceneImage(vp.id, 5, "nothing here")).rejects.toMatchObject({ code: "NO_SCENE" });
  });

  it("varies the movement from scene to scene", () => {
    expect(motionFilter(0, 1080, 1920, 3)).toContain("1+0.12*t/3");
    expect(motionFilter(1, 1080, 1920, 3)).toContain("1.12-0.12*t/3");
    expect(motionFilter(0, 1080, 1920, 3)).not.toBe(motionFilter(2, 1080, 1920, 3));
  });

  it("makes a still picture move, and the text arrive, over the scene", async () => {
    const ffmpeg = (await findFfmpeg())!;
    const photo = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: "#334455" } })
      .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600">${Array.from({ length: 30 }, (_, i) => `<rect x="${(i % 6) * 200}" y="${Math.floor(i / 6) * 320}" width="90" height="140" fill="hsl(${i * 12},70%,55%)"/>`).join("")}</svg>`) }])
      .png().toBuffer();
    const mp4 = await renderVideoFile({ format: "vertical", scenes: [{ durationSec: 3, onScreenText: "Moving text", background: photo }] });
    const dir = await mkdtemp(path.join(os.tmpdir(), "pm-motion-"));
    try {
      const file = path.join(dir, "v.mp4");
      await writeFile(file, mp4);
      const frame = async (t: string) => {
        const { stdout } = await promisify(execFile)(ffmpeg, ["-ss", t, "-i", file, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"], { encoding: "buffer", maxBuffer: 30 * 1024 * 1024 });
        return sharp(stdout as unknown as Buffer).resize(108, 192).raw().toBuffer();
      };
      const diff = (a: Buffer, b: Buffer) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
      // Between 1 and 2.4 seconds nothing fades, so any change comes from the zoom and pan.
      expect(diff(await frame("1.0"), await frame("2.4"))).toBeGreaterThan(4);
      // The picture shows from the first frame. The text and the shade behind it arrive after it, so the lower part gets darker.
      const lower = async (t: string) => (await sharp(await frame(t), { raw: { width: 108, height: 192, channels: 3 } }).extract({ left: 5, top: 110, width: 98, height: 40 }).toBuffer()).reduce((n, v) => n + v, 0);
      expect(await lower("0.05")).toBeGreaterThan((await lower("1.0")) * 1.05);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120000);
});
