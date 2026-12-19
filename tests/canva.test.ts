// Canva: the sign-in is safe, a design has real text, and an edited post always needs a new approval.
import { rm } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import JSZip from "jszip";
import sharp from "sharp";
import { GET as status, POST as settings } from "@/app/api/canva/route";
import { GET as callback } from "@/app/api/canva/callback/route";
import { GET as download, POST as act, PUT as upload } from "@/app/api/cmo/posts/[postId]/canva/route";
import { usesAi, withPost } from "@/buffer/queue";
import { stepMission } from "@/cmo/engine";
import { getDb, schema } from "@/db";
import type { CmoPlan } from "@/db/schema";
import { getSecret, saveSecret, setSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { proxy } from "@/proxy";
import { createFileResource } from "@/services/resources";
import { setupStub } from "./helpers/setup";
import { ownerRequest, signInOwner } from "./helpers/session";
import { CANVA_ID, CANVA_SECRET, startStubCanva } from "./helpers/stub-canva.mjs";

// API routes need a login: these tests call them as the owner.
beforeAll(async () => {
  await signInOwner();
});

// These tests send more requests in a minute than one owner would.
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => {}, checkLimit: () => {}, countHit: () => {} }));

const json = async (res: Response) => ({ status: res.status, body: await res.json() });
const call = async (body: unknown, host = "localhost:3000") => json(await settings(ownerRequest(`http://${host}/api/canva`, { method: "POST", headers: { host, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({}) } as never));
const back = (url: string) => callback(new NextRequest(url), { params: Promise.resolve({}) } as never);
const picture = (width: number, height: number, background = "#22aa66") => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();

describe("Canva", () => {
  let llm: Awaited<ReturnType<typeof setupStub>>;
  let canva: Awaited<ReturnType<typeof startStubCanva>>;
  let missionId: string;
  const get = async (id: string) => (await (await getDb()).select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, id)))[0];
  const ctx = (postId: string) => ({ params: Promise.resolve({ postId }) }) as never;
  const run = async (id: string, action: string) => json(await act(ownerRequest("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) }), ctx(id)));
  const put = async (id: string, files: [string, Buffer][]) => {
    const form = new FormData();
    for (const [name, data] of files) form.append("files", new File([new Uint8Array(data)], name));
    return json(await upload(ownerRequest("http://localhost/x", { method: "PUT", body: form }), ctx(id)));
  };
  const file = async (description = "Made by the AI CMO. Picture from AI Horde.", h = 1350) => (await createFileResource({ title: "Post", description, category: "campaign", trustLevel: "ai_draft", fileName: "post.png", data: await picture(1080, h), createdBy: "cmo" })).id;
  const source = (heading: string, backgroundId: string | null = null) => ({ width: 1080, height: 1350, heading, body: "Small steps win", footer: "acme.test", primary: "#3A2BE0", ink: "#14123F", showLogo: true, backgroundId });
  const post = async (fields: Partial<typeof schema.cmoPosts.$inferInsert> = {}) => (await (await getDb()).insert(schema.cmoPosts).values({ missionId, ref: "P1", title: "Glow", format: "image", channels: ["linkedin"], linkedinText: "Hello", resourceId: await file(), creative: [source("Hello & <world>")], scheduledAt: new Date(Date.now() + 86400000), status: "awaiting_approval", ...fields }).returning())[0];
  const slidesOf = async (data: Buffer) => {
    const zip = await JSZip.loadAsync(data);
    return Promise.all(Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort().map((f) => zip.file(f)!.async("string")));
  };
  const connect = async () => {
    await call({ clientId: CANVA_ID, clientSecret: CANVA_SECRET });
    const { body } = await call({ connect: true });
    const res = await fetch(body.url, { redirect: "manual" });
    return back(res.headers.get("location")!);
  };

  beforeAll(async () => {
    llm = await setupStub();
    canva = await startStubCanva();
    Object.assign(process.env, { CANVA_API_URL: canva.url, CANVA_AUTHORIZE_URL: `${canva.url}/authorize`, CANVA_WAIT_MS: "200", AUTH_SECRET: process.env.AUTH_SECRET || "test-secret-for-canva-32-characters" });
    await setSetting("cmo", { autonomy: "approve_each", freeImages: false, publishMode: "whatsapp" });
  });
  beforeEach(async () => {
    const db = await getDb();
    await db.delete(schema.cmoMissions);
    const plan = { summary: "", posts: [], brand: { name: "Acme", site: "acme.test", own: false } } as unknown as CmoPlan;
    missionId = (await db.insert(schema.cmoMissions).values({ goal: "Week", status: "running", plan }).returning())[0].id;
    Object.assign(canva.state, { slow: 1, import: "ok", export: "ok", scope: "ok", pages: [[1080, 1350]], imports: [], exports: 0 });
  });
  afterAll(async () => {
    await llm.close();
    await canva.close();
    for (const k of ["CANVA_API_URL", "CANVA_AUTHORIZE_URL", "CANVA_WAIT_MS"]) delete process.env[k];
    for (const d of [process.env.STORAGE_DIR!, process.env.OUTPUT_DIR!]) await rm(d, { recursive: true, force: true }).catch(() => {});
  });

  it("needs a connection before it sends anything", async () => {
    expect(await run((await post()).id, "open")).toMatchObject({ status: 400, body: { code: "CANVA_CONNECT" } });
    expect(canva.state.imports).toHaveLength(0);
  });

  it("signs in with PKCE through 127.0.0.1 and returns to where the owner was", async () => {
    await call({ clientId: CANVA_ID, clientSecret: CANVA_SECRET });
    const { body } = await call({ connect: true });
    const url = new URL(body.url);
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:3000/api/canva/callback");
    expect(JSON.stringify(body)).not.toContain(CANVA_SECRET);
    // A stranger's call with another state changes nothing.
    const wrong = await back("http://127.0.0.1:3000/api/canva/callback?code=x&state=guess");
    expect(wrong.headers.get("location")).toBe("/settings?tab=cmo&canva=failed");
    const there = (await fetch(body.url, { redirect: "manual" })).headers.get("location")!;
    expect((await back(there)).headers.get("location")).toBe("http://localhost:3000/settings?tab=cmo&canva=connected");
    // The same answer does not work twice.
    expect((await back(there)).headers.get("location")).toContain("canva=failed");
    const shown = await (await status(ownerRequest("http://localhost:3000/api/canva", { headers: { host: "localhost:3000" } }), { params: Promise.resolve({}) } as never)).text();
    expect(JSON.parse(shown)).toMatchObject({ connected: true, account: "Test Owner", hasSecret: true });
    for (const secret of [CANVA_SECRET, ...canva.state.access, ...canva.state.refresh]) expect(shown).not.toContain(secret);
  });

  it("says why a sign-in failed, and only the callback is open without a login", async () => {
    await call({ clientId: CANVA_ID, clientSecret: "wrong-secret" });
    const { body } = await call({ connect: true });
    const there = (await fetch(body.url, { redirect: "manual" })).headers.get("location")!;
    expect((await back(there)).headers.get("location")).toContain("canva=failed");
    const res = await json(await status(ownerRequest("http://localhost:3000/api/canva"), { params: Promise.resolve({}) } as never));
    expect(res.body).toMatchObject({ connected: false, problem: expect.stringContaining("client ID and secret") });
    expect(proxy(new NextRequest("http://127.0.0.1:3000/api/canva/callback?state=x")).status).toBe(200);
    expect(proxy(new NextRequest("http://127.0.0.1:3000/api/canva")).status).toBe(401);
  });

  it("makes a design with real text once, and opens the same one again", async () => {
    await connect();
    const p = await post();
    const first = await run(p.id, "open");
    expect(first).toMatchObject({ status: 200, body: { url: expect.stringContaining("/design-page?id=D") } });
    expect(canva.state.imports[0]).toMatchObject({ title: "P1 Glow", mime: expect.stringContaining("presentation") });
    const [slide] = await slidesOf(canva.state.imports[0].file);
    expect(slide).toContain("Hello &amp; &lt;world&gt;");
    expect(slide).toContain("Small steps win");
    expect((await run(p.id, "open")).body.url).toBe(first.body.url);
    expect(canva.state.imports).toHaveLength(1);
    // Deleted in Canva: it is made again.
    canva.state.designs.clear();
    expect((await run(p.id, "open")).status).toBe(200);
    expect(canva.state.imports).toHaveLength(2);
  });

  it("picks up a slow import instead of starting a second one", async () => {
    await connect();
    const p = await post();
    canva.state.slow = 8;
    expect(await run(p.id, "open")).toMatchObject({ status: 504, body: { code: "WAIT" } });
    for (let i = 0; i < 4 && (await run(p.id, "open")).status !== 200; i++);
    expect((await get(p.id)).canva?.id).toBeTruthy();
    expect(canva.state.imports).toHaveLength(1);
  });

  it("starts again after a failed import", async () => {
    await connect();
    const p = await post();
    canva.state.import = "failed";
    expect(await run(p.id, "open")).toMatchObject({ status: 400, body: { error: expect.stringContaining("could not be read") } });
    canva.state.import = "ok";
    expect((await run(p.id, "open")).status).toBe(200);
  });

  it("brings the edited picture back, and an approved post waits for approval again", async () => {
    await connect();
    const p = await post({ status: "scheduled", approvedAt: new Date() });
    await run(p.id, "open");
    canva.state.pages = [[2160, 2700]];
    expect(await run(p.id, "bring-back")).toMatchObject({ status: 200, body: { pictures: 1 } });
    const after = await get(p.id);
    expect(after).toMatchObject({ status: "awaiting_approval", approvedAt: null, creative: [] });
    expect(after.resourceId).not.toBe(p.resourceId);
    const [r] = await (await getDb()).select().from(schema.resources).where(eq(schema.resources.id, after.resourceId!));
    expect(await sharp(await getStorage().read(r.storageKey!)).metadata()).toMatchObject({ width: 1080, height: 1350, format: "jpeg" });
    // Instagram's AI label depends on this note.
    expect(r.description).toBe("Made by the AI CMO. Picture from AI Horde. Edited in Canva.");
    expect(await usesAi(after)).toBe(true);
  });

  it("refuses a wrong shape, extra pages and Pro elements, and keeps the old picture", async () => {
    await connect();
    const p = await post();
    await run(p.id, "open");
    canva.state.pages = [[1080, 1080]];
    expect(await run(p.id, "bring-back")).toMatchObject({ status: 400, body: { code: "SHAPE" } });
    canva.state.pages = [[1080, 1350], [1080, 1350]];
    expect((await run(p.id, "bring-back")).body.error).toContain("one picture");
    canva.state.export = "license";
    expect((await run(p.id, "bring-back")).body.error).toContain("Canva Pro");
    expect((await get(p.id)).resourceId).toBe(p.resourceId);
  });

  it("keeps the slide order of a carousel and takes an added slide", async () => {
    await connect();
    const ids = [await file(), await file("Slide 2 of 2.")];
    const p = await post({ format: "carousel", resourceId: ids[0], extraResourceIds: [ids[1]], creative: [source("One", ids[0]), source("Two")] });
    await run(p.id, "open");
    const slides = await slidesOf(canva.state.imports[0].file);
    expect(slides.map((s) => (s.includes("One") ? 1 : 2))).toEqual([1, 2]);
    canva.state.pages = [[1080, 1350], [1080, 1350], [1080, 1350]];
    expect((await run(p.id, "bring-back")).body.pictures).toBe(3);
    expect((await get(p.id)).extraResourceIds).toHaveLength(2);
  });

  it("never changes a post in Buffer, one that is out, or one being published", async () => {
    await connect();
    const held = { linkedin: { status: "scheduled", channelId: "c", channelName: "c", organizationId: "o", dueAt: new Date(Date.now() + 86400000).toISOString(), text: "", resourceId: "x", id: "b1" } } as never;
    const inBuffer = await post({ status: "in_buffer", bufferPosts: held, canva: { id: "D1", createdAt: "" } });
    const out = await post({ ref: "P2", status: "published", canva: { id: "D1", createdAt: "" } });
    const reel = await post({ ref: "P3", format: "reel" });
    for (const p of [inBuffer, out]) {
      expect((await run(p.id, "bring-back")).body.code).toBe("LOCKED");
      expect((await put(p.id, [["1.png", await picture(1080, 1350)]])).body.code).toBe("LOCKED");
    }
    expect((await run(reel.id, "open")).body.error).toContain("Video Studio");
    const due = await post({ ref: "P4", status: "scheduled", approvedAt: new Date(), scheduledAt: new Date(Date.now() - 60000) });
    await withPost(due.id, async () => {
      expect((await put(due.id, [["1.png", await picture(1080, 1350)]])).body.code).toBe("BUSY");
      await stepMission(missionId, new Date());
      expect((await get(due.id)).status).toBe("scheduled");
    });
  });

  it("works without a connection: download the design, upload the result in page order", async () => {
    await saveSecret("canva.tokens", null);
    const ids = [await file(), await file()];
    const p = await post({ format: "carousel", resourceId: ids[0], extraResourceIds: [ids[1]], creative: [], canva: { id: "D9", createdAt: "" } });
    const res = await download(ownerRequest("http://localhost/x"), ctx(p.id));
    expect(res.headers.get("content-disposition")).toContain("P1-design.pptx");
    expect(await slidesOf(Buffer.from(await res.arrayBuffer()))).toHaveLength(2);
    expect((await put(p.id, [["10.png", await picture(1080, 1350, "#0000ff")], ["2.png", await picture(1080, 1350, "#ff0000")]])).status).toBe(200);
    const after = await get(p.id);
    expect(after.canva).toBeNull();
    const [r] = await (await getDb()).select().from(schema.resources).where(eq(schema.resources.id, after.resourceId!));
    expect((await sharp(await getStorage().read(r.storageKey!)).stats()).channels[0].mean).toBeGreaterThan(240);
    expect((await put(p.id, [["a.png", Buffer.from("not a picture")], ["b.png", await picture(1080, 1350)]])).body.error).toContain("not a picture");
  });

  it("renews the sign-in once for requests at the same time, and asks to connect when it has ended", async () => {
    await connect();
    const [a, b] = [await post(), await post({ ref: "P2" })];
    canva.state.access.clear();
    const before = canva.state.refreshed;
    expect((await Promise.all([run(a.id, "open"), run(b.id, "open")])).map((r) => r.status)).toEqual([200, 200]);
    expect(canva.state.refreshed).toBe(before + 1);
    canva.state.scope = "missing";
    expect((await run(a.id, "open")).body.error).toContain("missing a permission");
    canva.state.scope = "ok";
    canva.state.access.clear();
    canva.state.refresh.clear();
    expect((await run(a.id, "open")).body.code).toBe("CANVA_CONNECT");
    expect(await getSecret("canva.tokens")).toBeNull();
  });

  it("disconnects at Canva too", async () => {
    await connect();
    await call({ disconnect: true });
    expect(canva.state.revoked).toHaveLength(1);
    expect(await getSecret("canva.tokens")).toBeNull();
  });
});
