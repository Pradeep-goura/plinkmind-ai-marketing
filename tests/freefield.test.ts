import "./helpers/storage";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import { PUT as putSettings } from "@/app/api/settings/route";
import { POST as postIntegration } from "@/app/api/integrations/route";
import { getImageConfig, getLimits, getSecret, getVideoConfig, saveSecret, setSetting } from "@/lib/settings";
import { startClip, waitForClip } from "@/media/ai-clips";
import { fillInputs, freefieldVideo, testFreefield } from "@/media/freefield";
import { generateAiImage } from "@/media/images";
import { listIntegrations } from "@/services/integrations";
import { ownerRequest, signInOwner } from "./helpers/session";
import { STUB_PASSCODE, startStubFreefield } from "./helpers/stub-freefield.mjs";

// The first bytes of an MP4, which the library checks for, and nothing playable after them.
const VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom0000isommp42"), Buffer.alloc(64)]);
let stub: Awaited<ReturnType<typeof startStubFreefield>>;
let backup: Awaited<ReturnType<typeof startStubFreefield>>;

const cfg = (model = "video-t2v", extraInput = {}) => ({ baseUrl: stub.url, apiKey: STUB_PASSCODE, model, extraInput });
const ask = { prompt: "A slow push in on a factory", durationSec: 5, aspectRatio: "9:16" as const };

async function useFreefield() {
  await setSetting("video", { provider: "freefield", model: "", baseUrl: stub.url, extraInput: {} });
  await saveSecret("video.apiKey", STUB_PASSCODE);
}

async function project() {
  const scene = { durationSec: 5, voiceover: "", onScreenText: "", visual: "A factory floor", aiPrompt: "Slow dolly shot of a factory" };
  const [row] = await (await getDb()).insert(schema.videoProjects).values({ title: "Freefield", brief: "b", format: "vertical", status: "planned", plan: { scenes: [scene] } as never }).returning();
  return row;
}

async function settled(projectId: string) {
  const db = await getDb();
  for (let i = 0; i < 200; i++) {
    const rows = await db.select().from(schema.videoClips).where(eq(schema.videoClips.projectId, projectId));
    if (rows.length && rows.every((r) => r.status !== "generating")) return rows;
    await Promise.all(rows.map((r) => waitForClip(r.id)));
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("The clips did not finish.");
}

beforeAll(async () => {
  Object.assign(process.env, { CLIP_POLL_MS: "10", CLIP_BUSY_RETRY_MS: "10", FREEFIELD_POLL_MS: "10" });
  const image = await sharp({ create: { width: 64, height: 96, channels: 3, background: "#224466" } }).png().toBuffer();
  stub = await startStubFreefield({ video: VIDEO, image });
  backup = await startStubFreefield({ video: VIDEO, image });
  await setSetting("limits", { ...(await getLimits()), maxAiClipsPerDay: 100 });
});

beforeEach(async () => {
  for (const s of [stub, backup]) Object.assign(s.state, { passcode: STUB_PASSCODE, down: false, limit: null, needs: {}, liteNeeds: null, failNext: null, posts: [] });
  await setSetting("video", {});
  await setSetting("videoBackup", {});
  await setSetting("image", {});
});

afterAll(async () => {
  await stub.close();
  await backup.close();
});

describe("Freefield settings", () => {
  it("needs an address, and works without a passcode", async () => {
    await setSetting("video", { provider: "freefield", model: "", baseUrl: "" });
    expect((await getVideoConfig()).problem).toMatch(/Freefield address/);
    await setSetting("video", { provider: "freefield", model: "", baseUrl: stub.url });
    expect(await getVideoConfig()).toMatchObject({ problem: null, model: "video-t2v" });
  });

  it("does not use the model and address left from another picture provider", async () => {
    await useFreefield();
    await setSetting("image", { provider: "freefield", model: "gpt-image-2.5-sunburst", baseUrl: "https://api.other.example/v1" });
    expect(await getImageConfig()).toMatchObject({ baseUrl: stub.url, model: "z-image", problem: null });
    await setSetting("image", { provider: "freefield", model: "create-image:lite", baseUrl: "" });
    expect((await getImageConfig()).model).toBe("create-image:lite");
  });

  it("uses the video studio for pictures when no other address is given", async () => {
    await setSetting("image", { provider: "freefield", model: "", baseUrl: "" });
    expect((await getImageConfig()).problem).toMatch(/Freefield address/);
    await useFreefield();
    expect(await getImageConfig()).toMatchObject({ baseUrl: stub.url, apiKey: STUB_PASSCODE, model: "z-image", problem: null });
    // The same address saved here without a passcode is still the same studio.
    await setSetting("image", { provider: "freefield", model: "", baseUrl: stub.url });
    expect(await getImageConfig()).toMatchObject({ baseUrl: stub.url, apiKey: STUB_PASSCODE });
    // With its own address, the video studio's passcode is not sent there.
    await setSetting("image", { provider: "freefield", model: "", baseUrl: "https://other.example" });
    expect(await getImageConfig()).toMatchObject({ baseUrl: "https://other.example", apiKey: null });
  });
});

describe("switching providers in Settings", () => {
  const put = async (body: object) => {
    const res = await putSettings(ownerRequest("http://localhost/api/settings", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(200);
  };

  it("never hands another provider's key to Freefield", async () => {
    await signInOwner();
    const base = { model: "", baseUrl: "", extraInput: "" };
    await put({ video: { ...base, provider: "agnes", apiKey: "agnes-key" } });
    await put({ video: { ...base, provider: "zhipu" } });
    expect(await getSecret("video.apiKey")).toBe("agnes-key");
    await put({ video: { ...base, provider: "freefield", baseUrl: stub.url } });
    expect(await getSecret("video.apiKey")).toBeNull();
    await put({ video: { ...base, provider: "freefield", baseUrl: stub.url, apiKey: STUB_PASSCODE } });
    await put({ video: { ...base, provider: "freefield", baseUrl: `${stub.url}/new` } });
    expect(await getSecret("video.apiKey")).toBe(STUB_PASSCODE);
  });
});

describe("Freefield clips", () => {
  it("makes a clip in the reel's shape and saves it", async () => {
    await useFreefield();
    const p = await project();
    await startClip({ projectId: p.id, sceneIndex: 0 });
    const [clip] = await settled(p.id);
    expect(clip).toMatchObject({ error: null, status: "done", provider: "freefield", model: "video-t2v" });
    expect(stub.state.posts).toEqual([{ app: "video-t2v", variant: null, fields: { prompt: "Slow dolly shot of a factory", duration: "5", aspect: "9:16 (Portrait Widescreen)" } }]);
  });

  it("signs in once, and again when the passcode cookie stops working", async () => {
    const { externalId } = await freefieldVideo.submit(cfg(), ask);
    const before = stub.state.logins;
    await freefieldVideo.check(cfg(), { externalId });
    expect(stub.state.logins).toBe(before);
    expect(await freefieldVideo.check(cfg(), { externalId })).toEqual({ state: "done", video: VIDEO });
    stub.state.passcode = "changed";
    await expect(freefieldVideo.submit(cfg(), ask)).rejects.toThrow(/rejected the passcode/);
  });

  it("starts from a picture with the image app", async () => {
    await freefieldVideo.submit(cfg(), { ...ask, image: { data: Buffer.from("png"), mimeType: "image/png" } });
    expect(stub.state.posts[0]).toMatchObject({ app: "video", fields: { image: { name: "start.png", type: "image/png", size: 3 } } });
  });

  it("uses the lite version when asked, or when only that is downloaded", async () => {
    await freefieldVideo.submit(cfg("video-t2v:lite"), ask);
    stub.state.needs = { "video-t2v": { kind: "pack", pack: "ltx" } };
    await freefieldVideo.submit(cfg(), ask);
    expect(stub.state.posts.map((p: { variant: string }) => p.variant)).toEqual(["lite", "lite"]);
    stub.state.liteNeeds = { kind: "pack", pack: "ltx-lite" } as never;
    await expect(freefieldVideo.submit(cfg(), ask)).rejects.toThrow(/download the ltx pack/);
  });

  it("says that a closed tunnel needs its new address", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = async () => { throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); };
    try {
      await expect(testFreefield({ ...cfg(), baseUrl: "https://gone.trycloudflare.com" }, "video")).rejects.toThrow(/Could not reach Freefield at gone.*copy the new address into Settings/);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("does not send the passcode over plain http to another computer", async () => {
    await expect(freefieldVideo.submit({ ...cfg(), baseUrl: "http://studio.example" }, ask)).rejects.toThrow(/https/);
  });

  it.each([
    ["the tunnel is closed", () => void (stub.state.down = true), /not running at the saved address/],
    ["the day's runs are used up", () => void (stub.state.limit = "this demo's 5 runs for today (UTC) are used up" as never), /limit was reached/],
    ["a run fails", () => void (stub.state.failNext = "out of memory" as never), /out of memory/],
  ])("moves to the backup when %s", async (_, breakIt, reason) => {
    await useFreefield();
    await setSetting("videoBackup", { provider: "freefield", model: "", baseUrl: backup.url });
    await saveSecret("video.backupKey", STUB_PASSCODE);
    breakIt();
    const p = await project();
    await startClip({ projectId: p.id, sceneIndex: 0 });
    const rows = await settled(p.id);
    expect(rows.find((r) => r.status === "failed")?.error).toMatch(reason);
    expect(rows.find((r) => r.status === "done")).toMatchObject({ providerSlot: 1 });
  });

  it("waits when the queue is full, because that passes", async () => {
    stub.state.limit = "2 run(s) are still going on this demo (it allows 2 at a time); try again when one finishes" as never;
    await expect(freefieldVideo.submit(cfg(), ask)).rejects.toMatchObject({ busy: true });
  });
});

describe("Freefield pictures", () => {
  it("makes a picture in the exact size asked for", async () => {
    await useFreefield();
    await setSetting("image", { provider: "freefield", model: "", baseUrl: "" });
    const { data } = await generateAiImage("A factory at dawn", 1080, 1920);
    expect(await sharp(data).metadata()).toMatchObject({ width: 1080, height: 1920, format: "png" });
    expect(stub.state.posts[0]).toMatchObject({ app: "z-image", fields: { width: "768", height: "1280" } });
  });

  it("refuses apps that need someone's photo, such as face swap", async () => {
    await expect(testFreefield(cfg("face-swap"), "image")).rejects.toThrow(/needs an image file/);
    expect(stub.state.posts).toEqual([]);
  });

  it("answers for pictures and clips apart, and forgets the answer when the setup changes", async () => {
    await signInOwner();
    await useFreefield();
    await setSetting("image", { provider: "freefield", model: "no-such-app", baseUrl: "" });
    const noParams = { params: Promise.resolve({}) } as never;
    const test = async () => (await postIntegration(ownerRequest("http://localhost/api/integrations", { method: "POST", body: JSON.stringify({ id: "freefield" }) }), noParams)).json();
    const line = async () => (await listIntegrations()).find((i) => i.id === "freefield");
    const bad = await test();
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/Pictures: .*"no-such-app".*video-t2v is ready for videos/);
    expect(await line()).toMatchObject({ status: "ready", lastTest: { ok: false } });

    await setSetting("image", { provider: "freefield", model: "", baseUrl: "" });
    expect((await test()).message).toMatch(/^Connected\. z-image is ready/);
    expect(await line()).toMatchObject({ status: "connected", lastTest: { ok: true } });

    await putSettings(ownerRequest("http://localhost/api/settings", { method: "PUT", body: JSON.stringify({ image: { provider: "", model: "", baseUrl: "" } }) }), noParams);
    expect((await line())?.lastTest).toBeUndefined();
  });
});

describe("Freefield inputs and test", () => {
  it("passes known extra inputs only, and keeps the length in range", () => {
    const app = { id: "x", inputs: [{ id: "prompt", type: "textarea" }, { id: "duration", type: "slider", min: 2, max: 4 }, { id: "enhance", type: "toggle" }] };
    expect(Object.fromEntries(fillInputs(app, { prompt: "p", ratio: 1, durationSec: 9 }, { enhance: false, other: "x" }))).toEqual({ prompt: "p", duration: "4", enhance: "false" });
  });

  it("is listed with a test that starts no run", async () => {
    expect((await listIntegrations()).some((i) => i.id === "freefield")).toBe(false);
    await useFreefield();
    expect((await listIntegrations()).find((i) => i.id === "freefield")).toMatchObject({ testable: true });
    expect(await testFreefield(cfg(), "video")).toMatch(/video-t2v is ready for videos/);
    expect(stub.state.posts).toEqual([]);
  });
});
