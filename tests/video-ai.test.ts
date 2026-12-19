import "./helpers/storage";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import { getVideoConfig, saveSecret, setSetting, getLimits } from "@/lib/settings";
import { listClips, startClip, waitForClip } from "@/media/ai-clips";
import { makeFootage } from "@/media/auto-footage";
import { findVideoUrl } from "@/media/ai-video";
import { bestFile, clearStockCache, fillWithStock, searchStock, stockKeywords, useStockClip } from "@/media/stock";
import { findFfmpeg, startRender, waitForRender } from "@/media/video";
import { createFileResource } from "@/services/resources";
import { listIntegrations } from "@/services/integrations";
import { startStubVideo, STUB_VIDEO_KEY } from "./helpers/stub-video.mjs";

const run = promisify(execFile);
let stub: Awaited<ReturnType<typeof startStubVideo>>;
let ffmpeg: string;

const scene = (text: string, extra: object = {}) => ({ durationSec: 2, voiceover: "", onScreenText: text, visual: `A visual for ${text}`, aiPrompt: `Slow dolly shot of ${text}`, ...extra });
const plan = (scenes: object[]) => ({ objective: "o", audience: "a", concept: "c", hook: "h", scenes, shotList: [], editingInstructions: "", musicSuggestion: "", socialCaption: "", callToAction: "", alternativeHooks: [], performanceMetrics: [] });

async function project(format = "vertical", scenes = [scene("Scene one"), scene("Scene two")]) {
  const db = await getDb();
  const [row] = await db.insert(schema.videoProjects).values({ title: `Clip test ${format}`, brief: "b", format, status: "planned", plan: plan(scenes) as never }).returning();
  return row;
}

async function getProject(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, id));
  return row;
}

function useProvider(provider: string, model: string, prefix = provider) {
  Object.assign(process.env, { VIDEO_PROVIDER: provider, VIDEO_API_KEY: STUB_VIDEO_KEY, VIDEO_MODEL: model, VIDEO_BASE_URL: `${stub.url}/${prefix}` });
}

function clearProvider() {
  for (const k of ["VIDEO_PROVIDER", "VIDEO_API_KEY", "VIDEO_MODEL", "VIDEO_BASE_URL"]) {
    delete process.env[k];
    for (const prefix of ["VIDEO_BACKUP_", "VIDEO_BACKUP2_", "VIDEO_BACKUP3_", "VIDEO_BACKUP4_"]) delete process.env[k.replace("VIDEO_", prefix)];
  }
}

function useBackup(provider: string, model: string, slot = 1) {
  const p = slot === 1 ? "VIDEO_BACKUP_" : `VIDEO_BACKUP${slot}_`;
  Object.assign(process.env, { [`${p}PROVIDER`]: provider, [`${p}API_KEY`]: STUB_VIDEO_KEY, [`${p}MODEL`]: model, [`${p}BASE_URL`]: `${stub.url}/${provider}` });
}

beforeAll(async () => {
  ffmpeg = (await findFfmpeg())!;
  // A real, small 16:9 clip, so the renderer has to crop it to fit other shapes.
  const dir = await mkdtemp(path.join(os.tmpdir(), "pm-clip-"));
  const file = path.join(dir, "clip.mp4");
  await run(ffmpeg, ["-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=24:duration=1.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
  stub = await startStubVideo(await readFile(file));
  await rm(dir, { recursive: true, force: true });
  process.env.CLIP_POLL_MS = "30";
  process.env.CLIP_BUSY_RETRY_MS = "30";
  await getDb();
  // These tests make many clips. The limit itself is tested on its own below.
  await setSetting("limits", { ...(await getLimits()), maxAiClipsPerDay: 200 });
});

afterEach(() => {
  clearProvider();
});

afterAll(async () => {
  await stub.close();
  await rm(process.env.STORAGE_DIR!, { recursive: true, force: true });
});

describe("AI video settings", () => {
  it("reports that no provider is set up, then that one is ready", async () => {
    expect((await getVideoConfig()).problem).toMatch(/No AI video provider/);
    let item = (await listIntegrations()).find((i) => i.id === "video-ai")!;
    expect(item.status).toBe("not_configured");
    useProvider("gemini", "gemini-omni-1.2-flash");
    item = (await listIntegrations()).find((i) => i.id === "video-ai")!;
    expect(item.status).toBe("ready");
    expect(item.name).toMatch(/Gemini/);
    expect(item.testable).toBe(false);
  });

  it("uses saved settings and an encrypted key, and asks for a model where none is preset", async () => {
    await setSetting("video", { provider: "replicate", model: "", baseUrl: "", extraInput: {} });
    expect((await getVideoConfig()).problem).toMatch(/Add your Replicate API key/);
    await saveSecret("video.apiKey", "r8_secret");
    expect((await getVideoConfig()).problem).toMatch(/Choose a video model/);
    await setSetting("video", { provider: "replicate", model: "owner/model", baseUrl: "", extraInput: { duration: 5 } });
    expect(await getVideoConfig()).toMatchObject({ provider: "replicate", apiKey: "r8_secret", baseUrl: "https://api.replicate.com/v1", extraInput: { duration: 5 }, problem: null });
    await saveSecret("video.apiKey", null);
    await setSetting("video", {});
  });

  it("presets the free Zhipu model", async () => {
    await setSetting("video", { provider: "zhipu", model: "", baseUrl: "", extraInput: {} });
    await saveSecret("video.apiKey", "zp-key");
    expect(await getVideoConfig()).toMatchObject({ provider: "zhipu", model: "cogvideox-flash", baseUrl: "https://open.bigmodel.cn/api/paas/v4", problem: null });
    await saveSecret("video.apiKey", null);
    await setSetting("video", {});
  });

  it("refuses to generate without a provider", async () => {
    const p = await project();
    await expect(startClip({ projectId: p.id, sceneIndex: 0 })).rejects.toMatchObject({ code: "VIDEO_NOT_CONFIGURED" });
  });
});

describe("Google Gemini clips", () => {
  it("generates a clip, saves it to the library and puts it in its scene", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    const p = await project("vertical");
    const clip = await startClip({ projectId: p.id, sceneIndex: 1 });
    expect(clip.status).toBe("generating");
    expect(clip.externalId).toBeTruthy();
    await waitForClip(clip.id);

    const [row] = (await listClips(p.id)).filter((c) => c.id === clip.id);
    expect(row.status).toBe("done");
    const db = await getDb();
    const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, row.resourceId!));
    expect(file.mimeType).toBe("video/mp4");
    expect(file.trustLevel).toBe("ai_draft");
    const updated = await getProject(p.id);
    expect(updated.plan!.scenes[1].clipResourceId).toBe(file.id);
    expect(updated.plan!.scenes[0].clipResourceId).toBeUndefined();

    const sent = stub.requests.find((r) => r.method === "POST" && r.path === "/gemini/interactions" && JSON.stringify(r.body).includes("Scene two"))!;
    expect(sent.body).toMatchObject({ model: "gemini-omni-1.2-flash", background: true, store: true, response_format: { type: "video", aspect_ratio: "9:16" } });
    // Scenes shorter than 3 seconds ask for 3, the shortest clip providers make. The renderer trims it.
    expect(sent.body.input).toMatch(/^3 second, 9:16 video\. Slow dolly shot of Scene two/);
  });

  it("can start from the scene's image", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3A2BE0" } }).png().toBuffer();
    const image = await createFileResource({ title: "Start frame", category: "content", trustLevel: "draft", fileName: "start.png", data: png });
    const p = await project("horizontal", [scene("With image", { imageResourceId: image.id })]);
    const clip = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "Camera rises over the showroom INSTANT", useSceneImage: true });
    await waitForClip(clip.id);
    expect((await listClips(p.id))[0].status).toBe("done");
    const sent = stub.requests.find((r) => r.method === "POST" && JSON.stringify(r.body ?? "").includes("Camera rises"))!;
    expect(sent.body.input[0]).toMatchObject({ type: "image", mime_type: "image/png" });
    expect(sent.body.input[1].text).toMatch(/^<FIRST_FRAME> 3 second, 16:9 video/);
  });

  it("records a blocked clip honestly and leaves the scene unchanged", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "Something BLOCKED by the filter" });
    await waitForClip(clip.id);
    const [row] = await listClips(p.id);
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/safety filter/);
    expect(row.resourceId).toBeNull();
    expect((await getProject(p.id)).plan!.scenes[0].clipResourceId).toBeUndefined();
  });

  it("explains a rejected key and an unknown model before any polling", async () => {
    const p = await project();
    useProvider("gemini", "gemini-omni-1.2-flash");
    process.env.VIDEO_API_KEY = "wrong";
    await expect(startClip({ projectId: p.id, sceneIndex: 0 })).rejects.toThrow(/rejected the API key/);
    useProvider("gemini", "unknown-model");
    await expect(startClip({ projectId: p.id, sceneIndex: 1 })).rejects.toThrow(/does not know this model/);
    const rows = await listClips(p.id);
    expect(rows.map((r) => r.status)).toEqual(["failed", "failed"]);
  });

  it("does not start a second clip for a scene that is still generating", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    const p = await project();
    const first = await startClip({ projectId: p.id, sceneIndex: 0 });
    await expect(startClip({ projectId: p.id, sceneIndex: 0 })).rejects.toMatchObject({ code: "ALREADY_RUNNING" });
    await waitForClip(first.id);
  });

  it("picks up a clip that was still generating when the server stopped", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    const p = await project();
    const res = await fetch(`${stub.url}/gemini/interactions`, { method: "POST", headers: { "x-goog-api-key": STUB_VIDEO_KEY, "content-type": "application/json" }, body: JSON.stringify({ model: "m", input: "resumed" }) });
    const { id } = (await res.json()) as { id: string };
    const db = await getDb();
    const [orphan] = await db.insert(schema.videoClips).values({ projectId: p.id, sceneIndex: 0, prompt: "resumed", provider: "gemini", model: "m", durationSec: 2, aspectRatio: "9:16", externalId: id }).returning();
    const [noJob] = await db.insert(schema.videoClips).values({ projectId: p.id, sceneIndex: 1, prompt: "never sent", provider: "gemini", model: "m", durationSec: 2, aspectRatio: "9:16" }).returning();
    await listClips(p.id);
    await waitForClip(orphan.id);
    const rows = await listClips(p.id);
    expect(rows.find((r) => r.id === orphan.id)!.status).toBe("done");
    expect(rows.find((r) => r.id === noJob.id)!.error).toMatch(/before the provider accepted/);
  });
});

describe("backup provider", () => {
  it("retries a clip Gemini blocks with the backup provider, and the scene gets the backup's clip", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    useBackup("zhipu", "cogvideox-flash");
    const p = await project();
    const first = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "A presenter PEOPLE talking to camera" });
    expect(first.provider).toBe("gemini");
    await waitForClip(first.id);
    let rows = await listClips(p.id);
    const failed = rows.find((r) => r.id === first.id)!;
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatch(/Google gave no reason[\s\S]*Trying Zhipu BigModel \(backup 1\) instead/);
    const backup = rows.find((r) => r.provider === "zhipu")!;
    expect(backup.prompt).toBe("A presenter PEOPLE talking to camera");
    await waitForClip(backup.id);
    rows = await listClips(p.id);
    expect(rows.find((r) => r.id === backup.id)!.status).toBe("done");
    expect((await getProject(p.id)).plan!.scenes[0].clipResourceId).toBe(rows.find((r) => r.id === backup.id)!.resourceId);
  });

  it("switches to the backup at once when the main provider refuses the request", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    process.env.VIDEO_API_KEY = "wrong";
    useBackup("zhipu", "cogvideox-flash");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    expect(clip.provider).toBe("zhipu");
    await waitForClip(clip.id);
    expect((await listClips(p.id)).map((r) => [r.provider, r.status])).toEqual([["zhipu", "done"], ["gemini", "failed"]]);
  });

  it("goes down the whole list of backups until one works, skipping empty slots", async () => {
    // The main account's key is refused, backup 1 (a second Gemini account) blocks people, backup 2 is empty, and backup 3 works.
    useProvider("gemini", "gemini-omni-1.2-flash");
    process.env.VIDEO_API_KEY = "wrong";
    useBackup("gemini", "gemini-omni-1.2-flash", 1);
    useBackup("zhipu", "cogvideox-flash", 3);
    const p = await project();
    const first = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "A presenter PEOPLE talking to camera" });
    expect(first).toMatchObject({ provider: "gemini", providerSlot: 1 });
    await waitForClip(first.id);
    const third = (await listClips(p.id)).find((r) => r.providerSlot === 3)!;
    expect(third.provider).toBe("zhipu");
    await waitForClip(third.id);
    const rows = await listClips(p.id);
    expect(rows.map((r) => [r.providerSlot, r.status]).sort()).toEqual([[0, "failed"], [1, "failed"], [3, "done"]]);
    expect(rows.find((r) => r.providerSlot === 1)!.error).toMatch(/Trying Zhipu BigModel \(backup 3\) instead/);
    expect((await getProject(p.id)).plan!.scenes[0].clipResourceId).toBe(rows.find((r) => r.providerSlot === 3)!.resourceId);
  });

  it("does not retry a clip the backup itself failed, and uses the backup alone when no main is set", async () => {
    useBackup("zhipu", "cogvideox-flash");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "Something BLOCKED here" });
    expect(clip.provider).toBe("zhipu");
    await waitForClip(clip.id);
    expect((await listClips(p.id)).map((r) => r.status)).toEqual(["failed"]);
  });
});

describe("free Zhipu clips", () => {
  it("keeps asking when the free model is busy, in English, then makes the clip", async () => {
    useProvider("zhipu", "cogvideox-flash");
    stub.busy.zhipu = 3;
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    expect(clip.status).toBe("generating");
    expect(clip.error).toMatch(/Zhipu BigModel is busy or its limit was reached\. The model is overloaded right now.*Trying again every minute/);
    await waitForClip(clip.id);
    await waitForClip(clip.id);
    const [row] = await listClips(p.id);
    expect(row).toMatchObject({ status: "done", error: null });
    expect(stub.busy.zhipu).toBe(0);
  });

  it("creates a job, polls async-result and saves the video", async () => {
    useProvider("zhipu", "cogvideox-flash");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    await waitForClip(clip.id);
    expect((await listClips(p.id))[0].status).toBe("done");
    const sent = stub.requests.find((r) => r.method === "POST" && r.path === "/zhipu/videos/generations" && r.body.prompt === "Slow dolly shot of Scene one")!;
    expect(sent.body).toEqual({ model: "cogvideox-flash", prompt: "Slow dolly shot of Scene one" });
    expect(stub.requests.some((r) => r.path.startsWith("/zhipu/async-result/"))).toBe(true);
  });

  it("reports a failed task and a wrong key", async () => {
    useProvider("zhipu", "cogvideox-flash");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "Something BLOCKED here" });
    await waitForClip(clip.id);
    expect((await listClips(p.id))[0].error).toMatch(/Zhipu BigModel could not make this clip/);
    process.env.VIDEO_API_KEY = "wrong";
    await expect(startClip({ projectId: p.id, sceneIndex: 1 })).rejects.toThrow(/rejected the API key/);
  });
});

describe("Agnes AI clips", () => {
  it("defaults to the free Flash model and sends a text job in the scene's shape", async () => {
    await setSetting("video", { provider: "agnes", model: "", baseUrl: "", extraInput: {} });
    await saveSecret("video.apiKey", "ag-key");
    expect(await getVideoConfig()).toMatchObject({ provider: "agnes", model: "agnes-video-2.5-flash", baseUrl: "https://apihub.agnes-ai.com/v1", problem: null });
    await saveSecret("video.apiKey", null);
    await setSetting("video", {});
    useProvider("agnes", "agnes-video-2.5-flash", "agnes/v1");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    await waitForClip(clip.id);
    expect((await listClips(p.id))[0].status).toBe("done");
    const sent = stub.requests.find((r) => r.method === "POST" && r.path === "/agnes/v1/videos")!;
    expect(sent.body).toMatchObject({ model: "agnes-video-2.5-flash", mode: "text", size: "720P", aspect_ratio: "9:16", prompt: "Slow dolly shot of Scene one" });
    expect(Number(sent.body.seconds)).toBeGreaterThanOrEqual(4);
    const poll = stub.requests.find((r) => r.path === "/agnes/agnesapi")!;
    expect(poll.query).toMatch(/video_id=video_\d+&model_name=agnes-video-2.5-flash/);
  });

  it("falls back to the task lookup when the video id is unknown, and reports a refused prompt", async () => {
    useProvider("agnes", "agnes-video-2.5-flash", "agnes/v1");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "Ocean waves LOSTID" });
    await waitForClip(clip.id);
    expect((await listClips(p.id))[0].status).toBe("done");
    expect(stub.requests.some((r) => /^\/agnes\/v1\/videos\/task_\d+$/.test(r.path))).toBe(true);
    const blocked = await startClip({ projectId: p.id, sceneIndex: 1, prompt: "Something BLOCKED here" });
    await waitForClip(blocked.id);
    expect((await listClips(p.id)).find((c) => c.id === blocked.id)!.error).toMatch(/Agnes AI could not make this clip\. Prompt rejected/);
  });
});

describe("marketplace clips", () => {
  it("fal.ai: sends the prompt, shape and extra inputs, then saves the result", async () => {
    await setSetting("video", { provider: "fal", model: "fal-ai/test-video", baseUrl: `${stub.url}/fal`, extraInput: { duration: "5" } });
    await saveSecret("video.apiKey", STUB_VIDEO_KEY);
    const p = await project("square");
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    await waitForClip(clip.id);
    expect((await listClips(p.id))[0].status).toBe("done");
    const sent = stub.requests.find((r) => r.method === "POST" && r.path === "/fal/fal-ai/test-video")!;
    expect(sent.body).toEqual({ prompt: "Slow dolly shot of Scene one", aspect_ratio: "1:1", duration: "5" });
    await saveSecret("video.apiKey", null);
    await setSetting("video", {});
  });

  it("fal.ai: treats a completed request with an error as a failure", async () => {
    useProvider("fal", "fal-ai/test-video");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0, prompt: "Something BLOCKED here" });
    await waitForClip(clip.id);
    expect((await listClips(p.id))[0].error).toMatch(/flagged/);
  });

  it("Replicate: works with a model name and with a pinned version", async () => {
    useProvider("replicate", "owner/video-model");
    const p = await project();
    const a = await startClip({ projectId: p.id, sceneIndex: 0 });
    await waitForClip(a.id);
    useProvider("replicate", "owner/video-model:abc123");
    const b = await startClip({ projectId: p.id, sceneIndex: 1 });
    await waitForClip(b.id);
    expect((await listClips(p.id)).map((c) => c.status)).toEqual(["done", "done"]);
    expect(stub.requests.some((r) => r.method === "POST" && r.path === "/replicate/models/owner/video-model/predictions")).toBe(true);
    const pinned = stub.requests.find((r) => r.method === "POST" && r.path === "/replicate/predictions")!;
    expect(pinned.body.version).toBe("abc123");
  });

  it("finds the video link in the result shapes models use", () => {
    expect(findVideoUrl({ video: { url: "https://x.test/a.mp4" } })).toBe("https://x.test/a.mp4");
    expect(findVideoUrl({ videos: [{ url: "https://x.test/b.mp4" }] })).toBe("https://x.test/b.mp4");
    expect(findVideoUrl("https://x.test/no-extension")).toBe("https://x.test/no-extension");
    expect(findVideoUrl(["https://x.test/c.mp4"])).toBe("https://x.test/c.mp4");
    expect(findVideoUrl({ result: { files: ["https://x.test/thumb.png", "https://x.test/d.webm"] } })).toBe("https://x.test/d.webm");
    expect(findVideoUrl({ images: [] })).toBeNull();
  });
});

describe("spending limit", () => {
  it("stops at the daily clip limit, and 0 turns clips off", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    const before = await getLimits();
    const db = await getDb();
    const used = (await db.select({ id: schema.videoClips.id }).from(schema.videoClips)).length;
    await setSetting("limits", { ...before, maxAiClipsPerDay: used });
    const p = await project();
    await expect(startClip({ projectId: p.id, sceneIndex: 0 })).rejects.toMatchObject({ code: "CLIP_LIMIT" });
    await setSetting("limits", { ...before, maxAiClipsPerDay: 0 });
    await expect(startClip({ projectId: p.id, sceneIndex: 0 })).rejects.toThrow(/limit of 0 AI clips/);
    await setSetting("limits", before);
  });
});

describe("rendering with clips", () => {
  it("plays the clip in its scene, keeps stills elsewhere, and keeps the total length", async () => {
    useProvider("gemini", "gemini-omni-1.2-flash");
    const p = await project("vertical", [scene("Clip scene"), scene("Still scene")]);
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    await waitForClip(clip.id);
    // The scene is 2 seconds and the clip is 1.5, so the clip loops to fill it.
    await startRender(p.id);
    await waitForRender(p.id);
    const done = await getProject(p.id);
    expect(done.error).toBeNull();
    expect(done.status).toBe("rendered");
    const db = await getDb();
    const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, done.outputResourceId!));
    expect(file.description).toMatch(/Includes video clips/);
    const output = `${process.env.STORAGE_DIR}/${file.storageKey}`;
    const probe = String(await run(ffmpeg, ["-i", output]).catch((e) => e.stderr));
    expect(probe).toMatch(/Duration: 00:00:0(3\.9|4\.0)/);
    expect(probe).toMatch(/1080x1920/);

    // The clip scene shows the colorful test pattern. The still scene is the dark brand background.
    const frame = async (t: string) => {
      const { stdout } = await run(ffmpeg, ["-ss", t, "-i", output, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"], { encoding: "buffer", maxBuffer: 20 * 1024 * 1024 });
      return sharp(await sharp(stdout as unknown as Buffer).extract({ left: 200, top: 800, width: 680, height: 300 }).toBuffer()).stats();
    };
    const clipStats = await frame("1.0");
    // The very first frame is what apps show before the video plays, so it must not be black.
    expect((await frame("0")).channels.reduce((n: number, c: { mean: number }) => n + c.mean, 0)).toBeGreaterThan(60);
    const stillStats = await frame("3.0");
    const spread = (s: Awaited<ReturnType<typeof frame>>) => s.channels.reduce((n: number, c: { stdev: number }) => n + c.stdev, 0);
    expect(spread(clipStats)).toBeGreaterThan(spread(stillStats) + 30);
  }, 120000);

  it("falls back to the still image when a scene's clip is not a video", async () => {
    const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const notVideo = await createFileResource({ title: "Not a video", category: "content", trustLevel: "draft", fileName: "x.png", data: png });
    const p = await project("square", [scene("Fallback", { clipResourceId: notVideo.id })]);
    await startRender(p.id);
    await waitForRender(p.id);
    expect((await getProject(p.id)).status).toBe("rendered");
  }, 60000);
});

describe("a reel made by the CMO", () => {
  async function reel(status: string, scenes = [scene("Late scene")]) {
    const db = await getDb();
    const p = await project("vertical", scenes);
    const [m] = await db.insert(schema.cmoMissions).values({ goal: "Make a reel" }).returning();
    const [post] = await db.insert(schema.cmoPosts).values({ missionId: m.id, ref: "P1", title: "Reel", format: "reel", videoProjectId: p.id, status }).returning();
    await startRender(p.id);
    await waitForRender(p.id);
    const first = (await getProject(p.id)).outputResourceId!;
    await db.update(schema.cmoPosts).set({ resourceId: first }).where(eq(schema.cmoPosts.id, post.id));
    const shown = async () => (await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, post.id)))[0].resourceId;
    return { p, first, shown };
  }

  it("shows the newest render after the reel is rendered again, but keeps what was already published", async () => {
    for (const status of ["sent_manual", "published"]) {
      const { p, first, shown } = await reel(status);
      await startRender(p.id);
      await waitForRender(p.id);
      const second = (await getProject(p.id)).outputResourceId!;
      expect(second).not.toBe(first);
      expect(await shown()).toBe(status === "published" ? first : second);
    }
  }, 120000);

  it("renders again by itself when an AI clip arrives after the reel was made", async () => {
    useProvider("zhipu", "cogvideox-flash");
    const { p, first, shown } = await reel("sent_manual");
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    await waitForClip(clip.id);
    await expect.poll(async () => (await shown()) !== first, { timeout: 60000 }).toBe(true);
    const done = await getProject(p.id);
    expect(done.status).toBe("rendered");
    const [file] = await (await getDb()).select().from(schema.resources).where(eq(schema.resources.id, (await shown())!));
    expect(file.description).toMatch(/Includes video clips/);
  }, 120000);
});

describe("a provider that cannot be reached", () => {
  it("is asked again instead of failing the clip", async () => {
    useProvider("zhipu", "cogvideox-flash");
    // Nothing listens on this port, so the connection is refused.
    process.env.VIDEO_BASE_URL = "http://127.0.0.1:59321/zhipu";
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    expect(clip.status).toBe("generating");
    expect(clip.error).toMatch(/Could not reach Zhipu BigModel.*Trying again every minute/);
    await waitForClip(clip.id);
    const [row] = await listClips(p.id);
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/Could not reach Zhipu BigModel/);
  });

  it("is given up on sooner when a backup is ready", async () => {
    useProvider("agnes", "agnes-video-2.5-flash", "agnes/v1");
    process.env.VIDEO_BASE_URL = "http://127.0.0.1:59321/agnes/v1";
    useBackup("zhipu", "cogvideox-flash");
    const p = await project();
    const clip = await startClip({ projectId: p.id, sceneIndex: 0 });
    await waitForClip(clip.id);
    const rows = await listClips(p.id);
    expect(rows.find((r) => r.id === clip.id)!.error).toMatch(/after 3 minutes[\s\S]*Trying Zhipu BigModel \(backup 1\) instead/);
    await waitForClip(rows.find((r) => r.provider === "zhipu")!.id);
    expect((await getProject(p.id)).plan!.scenes[0].clipResourceId).toBeTruthy();
  });
});

describe("free stock video", () => {
  it("needs a stock video key", async () => {
    await expect(searchStock("factory", "vertical")).rejects.toThrow(/Add a free Pixabay API key/);
  });

  it("turns a long scene description into a short search", () => {
    expect(stockKeywords("Photorealistic vertical smartphone video. A fictional presenter: a man in a hard hat explains a machine in a factory, medium close-up, steady camera")).toBe("man hard hat explains machine");
  });

  it("picks the file closest to the frame size", () => {
    const files = [
      { width: 360, height: 640, link: "https://x.test/sd" },
      { width: 1080, height: 1920, link: "https://x.test/hd" },
      { width: 2160, height: 3840, link: "https://x.test/uhd" },
      { width: 1080, height: 1920, link: "ftp://x.test/bad" },
    ];
    expect(bestFile(files, "vertical")!.link).toBe("https://x.test/hd");
    expect(bestFile([{ width: 640, height: 360, link: "https://x.test/tiny" }, { width: 1920, height: 1080, link: "https://x.test/medium" }], "horizontal")!.link).toBe("https://x.test/medium");
  });

  it("adds a stock clip to a scene with credit, and fills every empty scene with different clips", async () => {
    Object.assign(process.env, { PEXELS_API_KEY: "pexels-key", PEXELS_BASE_URL: `${stub.url}/pexels`, PM_TEST_ALLOW_LOCAL_FETCH: "1" });
    try {
      const results = await searchStock("factory worker", "vertical");
      expect(results.map((r) => r.author)).toEqual(["Creator 101", "Creator 102", "Creator 103"]);
      const search = stub.requests.findLast((r) => r.path.startsWith("/pexels/v1/videos/search"))!;
      expect(search.headers.authorization).toBe("pexels-key");

      const p = await project("vertical", [scene("One"), scene("Two"), scene("Three", { visual: "nothing nothing", onScreenText: "nothing" })]);
      const used = await useStockClip(p.id, 0, 101);
      expect(used.author).toBe("Creator 101");
      expect(stub.requests.findLast((r) => r.path.startsWith("/files/clip.mp4"))!.path).toBe("/files/clip.mp4?hd");
      const db = await getDb();
      const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, used.resourceId));
      expect(file).toMatchObject({ mimeType: "video/mp4", sourceUrl: "https://www.pexels.com/video/clip-101/" });
      expect(file.description).toMatch(/Stock video by Creator 101 on Pexels/);

      const filled = await fillWithStock(p.id);
      expect(filled).toEqual({ filled: [2], missed: [3] });
      const scenes = (await getProject(p.id)).plan!.scenes;
      expect(scenes[0].clipResourceId).toBe(used.resourceId);
      expect(scenes[1].clipResourceId).toBeTruthy();
      expect(scenes[1].clipResourceId).not.toBe(scenes[0].clipResourceId);
      expect(scenes[2].clipResourceId).toBeUndefined();

      // The clips render like any other footage.
      await startRender(p.id);
      await waitForRender(p.id);
      expect((await getProject(p.id)).status).toBe("rendered");
    } finally {
      for (const k of ["PEXELS_API_KEY", "PEXELS_BASE_URL", "PM_TEST_ALLOW_LOCAL_FETCH"]) delete process.env[k];
    }
  }, 120000);

  it("refuses a file on a host that is not Pexels", async () => {
    Object.assign(process.env, { PEXELS_API_KEY: "pexels-key", PEXELS_BASE_URL: `${stub.url}/pexels` });
    try {
      const p = await project();
      await expect(useStockClip(p.id, 0, 101)).rejects.toThrow(/unexpected host/);
    } finally {
      delete process.env.PEXELS_API_KEY;
      delete process.env.PEXELS_BASE_URL;
    }
  });
});

describe("free stock video from Pixabay", () => {
  const usePixabay = () => Object.assign(process.env, { PIXABAY_API_KEY: "pixabay-key", PIXABAY_BASE_URL: `${stub.url}/pixabay`, PM_TEST_ALLOW_LOCAL_FETCH: "1" });
  const clear = () => ["PIXABAY_API_KEY", "PIXABAY_BASE_URL", "PM_TEST_ALLOW_LOCAL_FETCH", "PEXELS_API_KEY", "PEXELS_BASE_URL"].forEach((k) => delete process.env[k]);

  it("searches Pixabay, lists footage of the right shape first, and keeps answers for 24 hours", async () => {
    usePixabay();
    clearStockCache();
    try {
      const searches = () => stub.requests.filter((r) => r.path.startsWith("/pixabay/videos/?")).length;
      const before = searches();
      const results = await searchStock("factory worker", "vertical");
      expect(results.map((r) => [r.source, r.id])).toEqual([["pixabay", 202], ["pixabay", 201], ["pixabay", 203]]);
      expect(results[0]).toMatchObject({ author: "maker202", pageUrl: "https://pixabay.com/videos/clip-202/", thumbnail: expect.stringContaining("thumb-202") });
      const sent = stub.requests.findLast((r) => r.path.startsWith("/pixabay/videos/?"))!;
      expect(sent.path).toMatch(/key=pixabay-key/);
      expect(sent.path).toMatch(/q=factory\+worker/);
      expect(sent.path).toMatch(/safesearch=true/);
      await searchStock("factory worker", "vertical");
      expect(searches()).toBe(before + 1);
    } finally {
      clear();
    }
  });

  it("reports a rejected key", async () => {
    Object.assign(process.env, { PIXABAY_API_KEY: "wrong", PIXABAY_BASE_URL: `${stub.url}/pixabay` });
    clearStockCache();
    try {
      await expect(searchStock("factory", "vertical")).rejects.toMatchObject({ code: "STOCK_AUTH" });
    } finally {
      clear();
    }
  });

  it("prefers Pexels when both keys are set", async () => {
    usePixabay();
    Object.assign(process.env, { PEXELS_API_KEY: "pexels-key", PEXELS_BASE_URL: `${stub.url}/pexels` });
    clearStockCache();
    try {
      expect((await searchStock("office", "vertical"))[0].source).toBe("pexels");
    } finally {
      clear();
    }
  });

  it("fills empty scenes with Pixabay clips, credits them, and renders", async () => {
    usePixabay();
    clearStockCache();
    try {
      const p = await project("vertical", [scene("One"), scene("Two")]);
      expect(await fillWithStock(p.id)).toEqual({ filled: [1, 2], missed: [] });
      const scenes = (await getProject(p.id)).plan!.scenes;
      expect(scenes[0].clipResourceId).not.toBe(scenes[1].clipResourceId);
      const db = await getDb();
      const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, scenes[0].clipResourceId!));
      expect(file.description).toMatch(/Stock video by maker202 on Pixabay: https:\/\/pixabay\.com\/videos\/clip-202\//);
      // The medium file is closest to a 1920-pixel frame.
      expect(stub.requests.findLast((r) => r.path.startsWith("/files/clip.mp4"))!.path).toBe("/files/clip.mp4?medium");
      await startRender(p.id);
      await waitForRender(p.id);
      expect((await getProject(p.id)).status).toBe("rendered");
    } finally {
      clear();
    }
  }, 120000);
});

describe("automatic footage", () => {
  const withPexels = () => Object.assign(process.env, { PEXELS_API_KEY: "pexels-key", PEXELS_BASE_URL: `${stub.url}/pexels`, PM_TEST_ALLOW_LOCAL_FETCH: "1", AUTO_FOOTAGE_POLL_MS: "20" });
  const dropPexels = () => {
    for (const k of ["PEXELS_API_KEY", "PEXELS_BASE_URL", "PM_TEST_ALLOW_LOCAL_FETCH", "AUTO_FOOTAGE_POLL_MS"]) delete process.env[k];
  };

  it("makes an AI clip for every scene, and uses stock video where the AI clip failed", async () => {
    useProvider("zhipu", "cogvideox-flash");
    withPexels();
    try {
      const p = await project("vertical", [scene("One"), scene("Two", { aiPrompt: "Something BLOCKED here", stockQuery: "factory worker" }), scene("Three")]);
      const result = await makeFootage(p.id, { maxWaitMs: 60000 });
      expect(result.ai).toEqual([0, 2]);
      expect(result.stock).toEqual([1]);
      expect(result.empty).toEqual([]);
      expect(result.notes.join(" ")).toMatch(/1 AI clip was not ready in time/);
      const scenes = (await getProject(p.id)).plan!.scenes;
      expect(scenes.every((s) => s.clipResourceId)).toBe(true);
      // The scene's own stock words were used for the search.
      expect(stub.requests.findLast((r) => r.path.startsWith("/pexels/v1/videos/search"))!.query).toMatch(/query=factory\+worker/);
    } finally {
      dropPexels();
    }
  }, 120000);

  it("does not wait forever for a busy free model: stock video fills in, and the AI clip never overwrites it", async () => {
    useProvider("zhipu", "cogvideox-flash");
    withPexels();
    stub.busy.zhipu = 1000;
    try {
      const p = await project("vertical", [scene("One", { stockQuery: "factory worker" })]);
      const result = await makeFootage(p.id, { maxWaitMs: 300 });
      expect(result).toMatchObject({ ai: [], stock: [0], empty: [] });
      const stockClip = (await getProject(p.id)).plan!.scenes[0].clipResourceId;
      stub.busy.zhipu = 0;
      const [clip] = await listClips(p.id);
      await waitForClip(clip.id);
      await waitForClip(clip.id);
      expect((await getProject(p.id)).plan!.scenes[0].clipResourceId).toBe(stockClip);
    } finally {
      stub.busy.zhipu = 0;
      dropPexels();
    }
  }, 120000);

  it("uses stock video alone when no AI video provider is set up, and says why", async () => {
    withPexels();
    try {
      const p = await project("vertical", [scene("One", { stockQuery: "factory worker" })]);
      const result = await makeFootage(p.id);
      expect(result).toMatchObject({ ai: [], stock: [0], empty: [] });
      expect(result.notes[0]).toMatch(/No AI video provider/);
    } finally {
      dropPexels();
    }
  });
});
