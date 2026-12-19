// Buffer: only approved posts go there, only on the company's own channels, and never twice.
import { rm } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import type { CmoPlan } from "@/db/schema";
import { GET as getBuffer, POST as postBuffer } from "@/app/api/buffer/route";
import { POST as postAction } from "@/app/api/cmo/posts/[postId]/[action]/route";
import { PATCH as patchPost } from "@/app/api/cmo/posts/[postId]/route";
import { decidePost, publish, setMissionState, stepMission, takeBack } from "@/cmo/engine";
import { forbidden, reviewPost, unknownPrices } from "@/cmo/review";
import { getSecret, saveSecret, setSetting } from "@/lib/settings";
import { createFileResource } from "@/services/resources";
import { setupStub } from "./helpers/setup";
import { ownerRequest, signInOwner } from "./helpers/session";
import { BUFFER_KEY, startStubBuffer } from "./helpers/stub-buffer.mjs";

// API routes need a login: these tests call them as the owner.
beforeAll(async () => {
  await signInOwner();
});

const MIN = 60000;
const call = async (body: unknown) => {
  const res = await postBuffer(ownerRequest("http://localhost/api/buffer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({}) } as never);
  return { status: res.status, body: await res.json() };
};

describe("checks before a post goes out", () => {
  it("finds prices that are not known, whatever way they are written", () => {
    expect(unknownPrices("Now ₹1,499 or $40, 20% off", '["$40.00"]')).toEqual(["₹1,499", "20% off"]);
    expect(unknownPrices("Only ₹1,499 this week. 3 steps.", "Plan: Rs 1499")).toEqual([]);
  });
  it("finds phrases the owner does not want", () => {
    expect(forbidden("The BEST serum ever", "best serum, guaranteed\ncheap")).toEqual(["best serum"]);
    expect(forbidden("anything", "")).toEqual([]);
  });
});

describe("Buffer", () => {
  let llm: Awaited<ReturnType<typeof setupStub>>;
  let buffer: Awaited<ReturnType<typeof startStubBuffer>>;
  let company: string;
  let other: string;
  let missionId: string;
  let picture: string;
  const now = new Date();
  const later = (min: number) => new Date(now.getTime() + min * MIN);
  const due = later(24 * 60);
  const get = async (id: string) => (await (await getDb()).select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, id)))[0];
  const mission = async () => (await (await getDb()).select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId)))[0];
  const post = async (fields: Partial<typeof schema.cmoPosts.$inferInsert> = {}) => (await (await getDb()).insert(schema.cmoPosts).values({ missionId, ref: "P1", title: "Glow", format: "image", channels: ["instagram", "linkedin"], caption: "Hello", linkedinText: "Hello there", hashtags: ["glow"], trackedLinks: { linkedin: "https://acme.test/?utm_source=linkedin" }, resourceId: picture, scheduledAt: due, status: "awaiting_approval", ...fields }).returning())[0];
  const act = async (id: string, action: string) => (await postAction(ownerRequest("http://localhost/x", { method: "POST" }), { params: Promise.resolve({ postId: id, action }) } as never));
  const run = async (at: Date) => { for (let i = 0; i < 10 && (await stepMission(missionId, at)); i++); };

  beforeAll(async () => {
    llm = await setupStub();
    buffer = await startStubBuffer();
    Object.assign(process.env, { BUFFER_API_URL: buffer.url, BUFFER_UPLOAD_URL: buffer.url, AUTH_SECRET: process.env.AUTH_SECRET || "test-secret-for-buffer-32-characters" });
    await setSetting("cmo", { autonomy: "approve_each", freeImages: false, publishMode: "whatsapp" });
    const db = await getDb();
    const brand = (name: string, url: string) => ({ name, url, oneLiner: "", products: [], audience: "", tone: [], valueProps: [] }) as never;
    company = (await db.insert(schema.adProjects).values({ name: "Acme", url: "https://acme.test/", status: "ready", brand: brand("Acme", "https://acme.test/") }).returning())[0].id;
    other = (await db.insert(schema.adProjects).values({ name: "Rival", url: "https://rival.test/", status: "ready", brand: brand("Rival", "https://rival.test/") }).returning())[0].id;
    picture = (await createFileResource({ title: "Post", description: "Picture from AI Horde.", category: "campaign", trustLevel: "ai_draft", fileName: "post.png", data: await sharp({ create: { width: 200, height: 250, channels: 3, background: "#fff" } }).png().toBuffer(), createdBy: "cmo" })).id;
  });
  beforeEach(async () => {
    const db = await getDb();
    await db.delete(schema.cmoMissions);
    const plan = { summary: "", posts: [], brand: { name: "Acme", site: "acme.test", own: false }, adProjectId: company } as unknown as CmoPlan;
    missionId = (await db.insert(schema.cmoMissions).values({ goal: "Week", adProjectId: company, status: "running", plan }).returning())[0].id;
    Object.assign(buffer.state, { posts: new Map(), uploads: [], created: 0, deleted: [], create: "ok", down: false });
  });
  afterAll(async () => {
    await llm.close();
    await buffer.close();
    for (const k of ["BUFFER_API_URL", "BUFFER_UPLOAD_URL"]) delete process.env[k];
    for (const d of [process.env.STORAGE_DIR!, process.env.OUTPUT_DIR!]) await rm(d, { recursive: true, force: true }).catch(() => {});
  });

  it("checks the key before saving it, and never shows it", async () => {
    expect(await call({ apiKey: "a-wrong-buffer-key" })).toMatchObject({ status: 400, body: { code: "BUFFER" } });
    expect(await getSecret("buffer.apiKey")).toBeFalsy();
    expect((await call({ apiKey: BUFFER_KEY })).status).toBe(200);
    const res = await getBuffer(ownerRequest("http://localhost/api/buffer"), { params: Promise.resolve({}) } as never);
    const text = await res.text();
    expect(text).not.toContain(BUFFER_KEY);
    expect(JSON.parse(text)).toMatchObject({ hasKey: true, problem: null });
  });

  it("keeps one company's channels away from another", async () => {
    expect((await call({ companyId: company, network: "instagram", channelId: "li1" })).status).toBe(400);
    expect((await call({ companyId: company, network: "linkedin", channelId: "li2" })).status).toBe(400);
    expect((await call({ companyId: company, network: "instagram", channelId: "ig1" })).status).toBe(200);
    expect((await call({ companyId: company, network: "linkedin", channelId: "li1" })).status).toBe(200);
    expect(await call({ companyId: other, network: "linkedin", channelId: "li1" })).toMatchObject({ status: 409 });
  });

  it("sends nothing before the owner approves, and then the exact text, files and time", async () => {
    const p = await post();
    await run(now);
    // Scheduled by another route, without the owner's approval.
    const loose = await post({ ref: "P2", status: "scheduled" });
    await run(now);
    expect(buffer.state.created).toBe(0);
    expect((await get(loose.id)).status).toBe("scheduled");

    await decidePost(p.id, true);
    await run(now);
    expect((await get(p.id)).status).toBe("in_buffer");
    const sent = [...buffer.state.posts.values()];
    expect(sent).toHaveLength(2);
    const ig = sent.find((x) => x.channelId === "ig1");
    expect(ig).toMatchObject({ text: "Hello\n\n#glow", mode: "customScheduled", schedulingType: "automatic", dueAt: due.toISOString(), metadata: { instagram: { type: "post", shouldShareToFeed: true, isAiGenerated: true } } });
    expect(sent.find((x) => x.channelId === "li1").text).toContain("utm_source=linkedin");
    expect(buffer.state.uploads).toHaveLength(1);
    expect(buffer.state.uploads[0].jpeg).toBe(true);
    await run(now);
    expect(buffer.state.created).toBe(2);
  });

  it("follows the posts until they are out", async () => {
    const p = await post();
    await decidePost(p.id, true);
    await run(now);
    for (const x of buffer.state.posts.values()) Object.assign(x, { status: "sent", sentAt: due.toISOString(), externalLink: "https://net.test/1" });
    await run(later(23 * 60));
    expect((await get(p.id)).status).toBe("in_buffer");
    await stepMission(missionId, later(24 * 60 + 2));
    const done = await get(p.id);
    expect(done.status).toBe("published");
    expect(done.bufferPosts.instagram).toMatchObject({ status: "sent", link: "https://net.test/1" });
  });

  it("does not send again when the answer was lost", async () => {
    const p = await post({ channels: ["linkedin"] });
    buffer.state.create = "lose";
    await decidePost(p.id, true);
    await run(now);
    expect((await get(p.id)).bufferPosts.linkedin.status).toBe("unknown");
    buffer.state.create = "ok";
    await run(later(3));
    expect((await get(p.id)).bufferPosts.linkedin).toMatchObject({ status: "scheduled", id: expect.any(String) });
    expect(buffer.state.created).toBe(1);
  });

  it("tries again when the post never arrived", async () => {
    const p = await post({ channels: ["linkedin"] });
    buffer.state.create = "lose-before";
    await decidePost(p.id, true);
    await run(now);
    buffer.state.create = "ok";
    await run(later(3));
    expect((await get(p.id)).status).toBe("in_buffer");
    expect(buffer.state.created).toBe(1);
  });

  it("waits when Buffer is busy or full, and hands the post over if Buffer refuses it", async () => {
    const p = await post({ channels: ["linkedin"] });
    buffer.state.create = "full";
    await decidePost(p.id, true);
    await run(now);
    expect((await get(p.id)).bufferPosts.linkedin).toMatchObject({ status: "waiting", error: "Scheduled post limit reached." });
    buffer.state.create = "ok";
    await run(later(30));
    expect(buffer.state.created).toBe(0);
    await run(later(61));
    expect((await get(p.id)).status).toBe("in_buffer");

    const bad = await post({ ref: "P2", channels: ["linkedin"] });
    buffer.state.create = "refuse";
    await decidePost(bad.id, true);
    await run(now);
    expect(await get(bad.id)).toMatchObject({ status: "scheduled", bufferPosts: { linkedin: { status: "failed" } } });
    await stepMission(missionId, later(24 * 60 + 1));
    await stepMission(missionId, later(24 * 60 + 1));
    expect((await get(bad.id)).status).toBe("sent_manual");
  });

  it("takes a post back, and locks it while Buffer has it", async () => {
    const p = await post();
    await decidePost(p.id, true);
    await run(now);
    expect((await act(p.id, "publish-now")).status).toBe(400);
    const edit = () => patchPost(ownerRequest("http://localhost/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ caption: "New" }) }), { params: Promise.resolve({ postId: p.id }) } as never);
    expect((await edit()).status).toBe(400);
    await takeBack(p.id);
    expect(buffer.state.posts.size).toBe(0);
    expect(await get(p.id)).toMatchObject({ status: "awaiting_approval", approvedAt: null, bufferPosts: {} });
    expect((await edit()).status).toBe(200);
    await run(now);
    expect(buffer.state.posts.size).toBe(0);
    // Changing a post after its approval asks for a new approval.
    await decidePost(p.id, true);
    expect((await edit()).status).toBe(200);
    expect((await get(p.id)).status).toBe("awaiting_approval");
  });

  it("will not say a post is back when one channel is already out", async () => {
    const p = await post();
    await decidePost(p.id, true);
    await run(now);
    [...buffer.state.posts.values()].find((x) => x.channelId === "ig1").status = "sent";
    await expect(takeBack(p.id)).rejects.toThrow(/already posted P1 on Acme IG/);
    expect([...buffer.state.posts.values()].map((x) => x.channelId)).toEqual(["ig1"]);
  });

  it("empties Buffer on pause, fills it again on resume, and warns when it cannot", async () => {
    const p = await post();
    await decidePost(p.id, true);
    await run(now);
    await setMissionState(missionId, "pause");
    expect(buffer.state.posts.size).toBe(0);
    await setMissionState(missionId, "resume");
    await run(now);
    expect(buffer.state.posts.size).toBe(2);
    expect((await get(p.id)).status).toBe("in_buffer");
    buffer.state.down = true;
    await setMissionState(missionId, "stop");
    expect((await mission()).error).toContain("still in Buffer");
  });

  it("does not post by another route what failed or was deleted in Buffer", async () => {
    const p = await post();
    await decidePost(p.id, true);
    await run(now);
    const [a, b] = [...buffer.state.posts.values()];
    Object.assign(a, { status: "error", error: { message: "Token expired" } });
    buffer.state.posts.delete(b.id);
    await stepMission(missionId, later(24 * 60 + 2));
    const row = await get(p.id);
    expect(row.status).toBe("failed");
    expect(row.error).toContain("Token expired");
    expect(row.error).toContain("deleted in Buffer");
    expect(row.results).toEqual({});
  });

  it("a channel without Buffer still follows the old way, beside the one with it", async () => {
    await call({ companyId: company, network: "instagram", channelId: "" });
    const p = await post();
    await decidePost(p.id, true);
    await run(now);
    expect((await get(p.id)).status).toBe("scheduled");
    expect([...buffer.state.posts.values()].map((x) => x.channelId)).toEqual(["li1"]);
    const [m] = [await mission()];
    const row = await publish(m, await get(p.id));
    expect(row).toMatchObject({ status: "in_buffer", results: { manual: true } });
    for (const x of buffer.state.posts.values()) x.status = "sent";
    await stepMission(missionId, later(24 * 60 + 2));
    expect((await get(p.id)).status).toBe("published");
    await call({ companyId: company, network: "instagram", channelId: "ig2" });
  });

  it("only reminds on a personal Instagram profile, and stops posts that cannot go out", async () => {
    const choices = (await (await getDb()).select().from(schema.adProjects).where(eq(schema.adProjects.id, company)))[0].bufferChannels;
    const facts = { own: false, choices, publishMode: "auto" as const, neverSay: "", known: "" };
    const p = await post({ channels: ["instagram"] });
    expect(await reviewPost(p, facts)).toMatchObject({ routes: [{ via: "reminder", name: "Personal IG" }], aiLabel: true });
    await decidePost(p.id, true);
    await run(now);
    expect([...buffer.state.posts.values()][0].schedulingType).toBe("notification");

    const long = await post({ ref: "P3", linkedinText: "x".repeat(3000) });
    await expect(decidePost(long.id, true)).rejects.toThrow(/The limit is 3000/);
    expect((await get(long.id)).status).toBe("awaiting_approval");
  });

  it("keeps the key while posts are in Buffer", async () => {
    const p = await post({ channels: ["linkedin"] });
    await decidePost(p.id, true);
    await run(now);
    expect((await call({ clearKey: true })).status).toBe(400);
    await takeBack(p.id);
    expect((await call({ clearKey: true })).status).toBe(200);
    await saveSecret("buffer.apiKey", null);
  });
});
