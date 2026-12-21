import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import { getSetting, saveSecret, setSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { generateAiImage } from "@/media/images";
import { handleInbound } from "@/cmo/concierge";
import { approvePlan, createMission, publish, scheduleTime, setMissionState, stepMission } from "@/cmo/engine";
import { mediaToken, publicMediaUrl, readMediaToken } from "@/cmo/media-link";
import { parseInbound, sendFile, sendText, validSignature } from "@/cmo/whatsapp";
import { createFileResource } from "@/services/resources";
import { setupStub } from "./helpers/setup";
import { LI_TOKEN, META_TOKEN, startStubSocial, WA_TOKEN } from "./helpers/stub-social.mjs";

let llm: Awaited<ReturnType<typeof setupStub>>;
let social: Awaited<ReturnType<typeof startStubSocial>>;
const prompts: { system: string; user: string }[] = [];
let reviews = 0;
let concierge: Record<string, unknown> = { action: "chat", reply: "Hi" };

function brain(req: { messages: { role: string; content: string }[] }) {
  const system = req.messages[0].content;
  const user = req.messages.at(-1)!.content;
  prompts.push({ system, user });
  const reply = (v: unknown) => ({ content: JSON.stringify(v) });
  if (system.includes("Chief Marketing Officer")) {
    return reply({
      summary: "Two posts to grow reach.",
      objective: "Reach 5,000 people",
      audience: "Training managers",
      pillars: ["Proof", "How it works"],
      kpis: ["Reach", "Engagement rate"],
      needs: ["Photos of the headset in use"],
      posts: [
        { title: "Why VR training sticks", format: "image", channels: ["instagram", "linkedin", "tiktok"], day: 0, time: "09:30", pillar: "Proof", brief: "Explain retention." },
        { title: "60-second AR demo", format: "Reel", channels: "instagram", day: 1, time: "19:00", pillar: "How it works", brief: "Show the app." },
      ],
    });
  }
  if (system.includes("You are the Copywriter")) {
    const reel = user.includes('"format":"reel"');
    return reply({
      caption: reel ? "See AR training in 60 seconds.\nVisit plinkmind.tech" : "Training that sticks.\nVisit plinkmind.tech",
      linkedinText: "Most training is forgotten in a week. Here is how immersive practice changes that.",
      hashtags: ["#AR", "VR training", "XR"],
      onImageText: "Training that sticks",
      imagePrompt: "A trainee wearing a VR headset in a bright workshop",
      ...(reel ? { scenes: [{ onScreenText: "Meet AR training", aiPrompt: "A headset on a desk", durationSec: 2 }, { onScreenText: "Try it free", aiPrompt: "A trainee smiling", durationSec: 2 }] } : {}),
    });
  }
  if (system.includes("You are the Reviewer")) {
    // The first draft is sent back once, so the agents' back-and-forth is covered.
    return reply(reviews++ === 0 ? { verdict: "revise", score: 5, notes: ["Make the hook sharper"] } : { verdict: "approve", score: 8, notes: [] });
  }
  if (system.includes("You are the Analyst")) return reply({ report: "Reel reached 1,200 people.", learnings: ["Reels beat pictures for reach"] });
  if (system.includes("WhatsApp concierge")) return reply(concierge);
  return reply({});
}

async function mission(id: string) {
  const db = await getDb();
  const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, id));
  const posts = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, id));
  return { m, posts: posts.sort((a, b) => a.ref.localeCompare(b.ref)) };
}

async function runUntil(id: string, status: string, now = new Date(), max = 15) {
  // A step already running for this mission (started from WhatsApp) makes stepMission wait its turn.
  for (let i = 0, tries = 0; i < max && tries < 2000; tries++) {
    if ((await mission(id)).m.status === status) return;
    if (await stepMission(id, now)) i++;
    else await new Promise((r) => setTimeout(r, 20));
  }
  expect((await mission(id)).m.status).toBe(status);
}

const waSent = () => social.requests.filter((r) => r.path.endsWith("/123456/messages")).map((r) => r.body);

function useWhatsApp() {
  Object.assign(process.env, { WHATSAPP_TOKEN: WA_TOKEN, WHATSAPP_PHONE_NUMBER_ID: "123456", WHATSAPP_OWNER_PHONE: "+91 98765 43210", WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_GRAPH_URL: social.url });
}

beforeAll(async () => {
  llm = await setupStub();
  llm.state.brain = brain;
  social = await startStubSocial();
  Object.assign(process.env, { AI_HORDE_URL: `${social.url}/horde`, HORDE_POLL_MS: "5", SOCIAL_POLL_MS: "5", PUBLIC_BASE_URL: "https://public.test" });
  useWhatsApp();
});

beforeEach(async () => {
  reviews = 0;
  social.state.waWindowClosed = false;
  social.state.igFail = false;
  await setSetting("cmo", {});
});

afterAll(async () => {
  await llm.close();
  await social.close();
});

describe("free pictures from AI Horde", () => {
  it("queues, waits, downloads and resizes, anonymously", async () => {
    Object.assign(process.env, { IMAGE_PROVIDER: "aihorde", IMAGE_BASE_URL: `${social.url}/horde` });
    try {
      const img = await generateAiImage("A VR headset", 1080, 1350);
      expect(await sharp(img.data).metadata()).toMatchObject({ width: 1080, height: 1350, format: "png" });
      const job = social.requests.findLast((r) => r.path === "/horde/generate/async")!;
      expect(job.headers.apikey).toBe("0000000000");
      expect(job.body.params.width % 64).toBe(0);
      expect(job.body.params.width * job.body.params.height).toBeLessThanOrEqual(512 * 768);
      expect(job.body).toMatchObject({ nsfw: false, censor_nsfw: true });
      social.state.hordeCensored = true;
      await expect(generateAiImage("x", 512, 512)).rejects.toThrow(/filtered by its safety check/);
    } finally {
      social.state.hordeCensored = false;
      delete process.env.IMAGE_PROVIDER;
      delete process.env.IMAGE_BASE_URL;
    }
  });
});

describe("public media links", () => {
  it("only opens with an untouched, unexpired signature", async () => {
    const t = mediaToken("00000000-0000-0000-0000-000000000001", "jpg", 1000, 0);
    expect(readMediaToken(t, 500)).toEqual({ resourceId: "00000000-0000-0000-0000-000000000001", format: "jpg", workspaceId: "owner" });
    expect(readMediaToken(t, 2000)).toBeNull();
    expect(readMediaToken(t.replace(/.$/, (c) => (c === "A" ? "B" : "A")), 500)).toBeNull();
    const forged = `${Buffer.from(JSON.stringify({ r: "other", f: "original", e: 9e15 })).toString("base64url")}.${t.split(".")[1]}`;
    expect(readMediaToken(forged, 500)).toBeNull();
    expect(await publicMediaUrl("abc", "jpg")).toMatch(/^https:\/\/public\.test\/api\/public\/media\/[\w-]+\.[\w-]+\/post\.jpg$/);
  });
});

describe("WhatsApp", () => {
  it("checks Meta's signature on incoming calls", () => {
    const body = '{"x":1}';
    const sig = `sha256=${createHmac("sha256", "app-secret").update(body).digest("hex")}`;
    expect(validSignature(body, sig, "app-secret")).toBe(true);
    expect(validSignature(body + " ", sig, "app-secret")).toBe(false);
    expect(validSignature(body, null, "app-secret")).toBe(false);
    expect(validSignature(body, sig, null)).toBe(false);
  });

  it("reads text, button taps and files, and ignores delivery receipts", () => {
    const msgs = parseInbound({
      entry: [{ changes: [{ value: {
        statuses: [{ id: "x", status: "delivered" }],
        messages: [
          { from: "919876543210", id: "m1", type: "text", text: { body: "hello" } },
          { from: "919876543210", id: "m2", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "plan_ok:abc", title: "Approve plan" } } },
          { from: "919876543210", id: "m3", type: "image", image: { id: "inbound-media-1", mime_type: "image/jpeg", caption: "headset" } },
        ],
      } }] }],
    });
    expect(msgs).toEqual([
      { from: "919876543210", id: "m1", type: "text", text: "hello" },
      { from: "919876543210", id: "m2", type: "button", buttonId: "plan_ok:abc", title: "Approve plan" },
      { from: "919876543210", id: "m3", type: "media", mediaId: "inbound-media-1", mimeType: "image/jpeg", caption: "headset", fileName: undefined },
    ]);
  });

  it("sends to the owner only, uploads files, and waits when the 24-hour window is closed", async () => {
    expect(await sendText("hi")).toEqual({ sent: true });
    expect(waSent().at(-1)).toMatchObject({ to: "919876543210", type: "text", text: { body: "hi" } });
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).png().toBuffer();
    const file = await createFileResource({ title: "Post", category: "campaign", trustLevel: "ai_draft", fileName: "p.png", data: png });
    await sendFile(file.id, "caption");
    expect(waSent().at(-1)).toMatchObject({ type: "image", image: { id: expect.stringMatching(/^media-/), caption: "caption" } });
    social.state.waWindowClosed = true;
    expect(await sendText("later")).toEqual({ sent: false, reason: "window_closed" });
    const db = await getDb();
    const waiting = await db.select().from(schema.waMessages).where(eq(schema.waMessages.status, "waiting_for_reply"));
    expect(waiting.at(-1)!.body).toBe("later");
  });
});

describe("the AI CMO", () => {
  it("plans, waits for approval, writes with a review round, makes a picture and a reel, sends them, and reports", async () => {
    await setSetting("cmo", { autonomy: "approve_plan", publishMode: "whatsapp", channels: ["instagram", "linkedin"] });
    const created = await createMission("Grow Plinkmind's reach this week");
    await stepMission(created.id);
    let { m, posts } = await mission(created.id);
    expect(m.status).toBe("awaiting_plan");
    expect(posts.map((p) => [p.ref, p.format, p.channels])).toEqual([["P1", "image", ["instagram", "linkedin"]], ["P2", "reel", ["instagram"]]]);
    const buttons = waSent().find((b) => b.type === "interactive")!;
    expect(buttons.interactive.action.buttons.map((b: any) => b.reply.id)).toEqual([`plan_ok:${m.id}`, `plan_change:${m.id}`]);
    expect(waSent().some((b) => b.type === "text" && b.text.body.includes("Photos of the headset in use"))).toBe(true);

    const start = new Date();
    await approvePlan(m.id, start);
    await runUntil(m.id, "running", start);
    ({ m, posts } = await mission(m.id));
    expect(posts.every((p) => p.status === "scheduled" && p.resourceId)).toBe(true);
    expect(posts[0]).toMatchObject({ revisions: 1, hashtags: ["AR", "VRtraining", "XR"] });
    expect(posts[1].videoProjectId).toBeTruthy();
    const db = await getDb();
    const [reelFile] = await db.select().from(schema.resources).where(eq(schema.resources.id, posts[1].resourceId!));
    expect(reelFile.mimeType).toBe("video/mp4");
    // The team talked: the Reviewer sent a draft back and the Copywriter rewrote it.
    expect(m.log.some((e) => e.agent === "Reviewer" && e.to === "Copywriter" && /Sending it back/.test(e.text))).toBe(true);
    expect(prompts.some((p) => p.system.includes("You are the Copywriter") && p.user.includes("Make the hook sharper"))).toBe(true);
    // No image provider or stock key is set, so the picture is a free public-domain photo from Openverse.
    expect(m.log.some((e) => e.agent === "Designer" && /Openverse/.test(e.text))).toBe(true);

    const later = new Date(Date.now() + 3 * 24 * 3600 * 1000);
    await runUntil(m.id, "done", later);
    ({ m, posts } = await mission(m.id));
    expect(posts.map((p) => p.status)).toEqual(["sent_manual", "sent_manual"]);
    const sent = waSent();
    expect(sent.some((b) => b.type === "text" && b.text.body.startsWith("*Instagram caption*") && b.text.body.includes("#VRtraining"))).toBe(true);
    expect(sent.some((b) => b.type === "video")).toBe(true);
    expect(m.report).toBe("Reel reached 1,200 people.");
    expect(await getSetting<string[]>("cmo.learnings", [])).toContain("Reels beat pictures for reach");
  }, 180000);

  it("stops with the reason when no post could be made, and Resume makes the failed ones again", async () => {
    await setSetting("cmo", { autonomy: "approve_plan", publishMode: "whatsapp", channels: ["instagram", "linkedin"] });
    const created = await createMission("Show the AR demo");
    await stepMission(created.id);
    await approvePlan(created.id, new Date());
    llm.state.brain = (r: Parameters<typeof brain>[0]) => (r.messages[0].content.includes("You are the Copywriter") ? { httpStatus: 400, message: "model not found" } : brain(r));
    try {
      await runUntil(created.id, "failed");
    } finally {
      llm.state.brain = brain;
    }
    let { m, posts } = await mission(created.id);
    expect(posts.map((p) => p.status)).toEqual(["failed", "failed"]);
    expect(m.error).toMatch(/None of the 2 posts could be made.*model not found/);
    expect(m.log.some((e) => /Everything is produced|All posts are out/.test(e.text))).toBe(false);
    expect(m.report).toBeFalsy();

    await setMissionState(m.id, "resume");
    ({ posts } = await mission(m.id));
    expect(posts.map((p) => [p.status, p.error])).toEqual([["planned", null], ["planned", null]]);
    await runUntil(m.id, "running");
    ({ m, posts } = await mission(m.id));
    expect(posts.every((p) => p.resourceId)).toBe(true);

    // A finished goal with a post that was never made can be picked up again too.
    const db = await getDb();
    await db.update(schema.cmoPosts).set({ status: "failed", resourceId: null }).where(eq(schema.cmoPosts.id, posts[0].id));
    await db.update(schema.cmoPosts).set({ status: "skipped" }).where(eq(schema.cmoPosts.id, posts[1].id));
    await db.update(schema.cmoMissions).set({ status: "done" }).where(eq(schema.cmoMissions.id, m.id));
    await setMissionState(m.id, "resume");
    ({ m, posts } = await mission(m.id));
    expect([m.status, posts[0].status, posts[1].status]).toEqual(["producing", "planned", "skipped"]);
    await setMissionState(m.id, "stop");
  }, 180000);

  it("posts to Instagram and LinkedIn by itself, reads results a day later, and uses the owner's photos", async () => {
    await setSetting("cmo", { autonomy: "full", publishMode: "auto", channels: ["instagram", "linkedin"] });
    Object.assign(process.env, { META_ACCESS_TOKEN: META_TOKEN, META_GRAPH_URL: social.url, LINKEDIN_TOKEN: LI_TOKEN, LINKEDIN_AUTHOR: "urn:li:organization:42", LINKEDIN_BASE_URL: social.url });
    await setSetting("meta", { instagramUserId: "1789" });
    try {
      const created = await createMission("Launch the AR demo");
      await stepMission(created.id);
      expect((await mission(created.id)).m.status).toBe("producing");
      // The owner sends a real photo, which the Designer should use instead of an AI picture.
      const db = await getDb();
      const photo = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#ff0000" } }).png().toBuffer();
      const res = await createFileResource({ title: "Headset photo", category: "company", trustLevel: "verified_company", fileName: "h.png", data: photo });
      const [req] = await db.select().from(schema.cmoRequests).where(eq(schema.cmoRequests.missionId, created.id));
      await db.update(schema.cmoRequests).set({ resourceIds: [res.id], status: "answered" }).where(eq(schema.cmoRequests.id, req.id));

      const now = new Date();
      await runUntil(created.id, "running", now);
      const later = new Date(Date.now() + 2 * 24 * 3600 * 1000);
      await stepMission(created.id, later);
      await stepMission(created.id, later);
      let { posts } = await mission(created.id);
      expect(posts.map((p) => p.status)).toEqual(["published", "published"]);
      expect(posts[0].results).toMatchObject({ instagram: { mediaId: expect.stringMatching(/^igmedia-/), permalink: expect.stringContaining("instagram.com") }, linkedin: { postUrn: "urn:li:share:777" } });

      // Instagram downloads the picture as a JPEG from a signed public link.
      const container = social.requests.find((r) => r.path.endsWith("/1789/media") && r.body.image_url)!;
      const token = new URL(container.body.image_url).pathname.split("/")[4];
      expect(readMediaToken(token)).toEqual({ resourceId: posts[0].resourceId, format: "jpg", workspaceId: "owner" });
      expect(container.body.caption).toContain("#XR");
      const reelContainer = social.requests.find((r) => r.path.endsWith("/1789/media") && r.body.media_type === "REELS")!;
      expect(reelContainer.body.video_url).toMatch(/^https:\/\/public\.test\/api\/public\/media\//);
      // LinkedIn got the picture first, then a post that uses it.
      const liPost = social.requests.find((r) => r.path === "/rest/posts")!;
      expect(liPost.headers["linkedin-version"]).toBe("202610");
      expect(liPost.body).toMatchObject({ author: "urn:li:organization:42", visibility: "PUBLIC", lifecycleState: "PUBLISHED", content: { media: { id: "urn:li:image:C4D" } } });
      // The Designer used the owner's photo, not an AI picture.
      const { m } = await mission(created.id);
      expect(m.log.some((e) => e.agent === "Designer" && /your photo/.test(e.text))).toBe(true);

      await runUntil(created.id, "done", new Date(Date.now() + 4 * 24 * 3600 * 1000), 10);
      ({ posts } = await mission(created.id));
      expect(posts[0].metrics).toMatchObject({ reach: 1200, likes: 85, saved: 14 });
    } finally {
      for (const k of ["META_ACCESS_TOKEN", "META_GRAPH_URL", "LINKEDIN_TOKEN", "LINKEDIN_AUTHOR", "LINKEDIN_BASE_URL"]) delete process.env[k];
      await setSetting("meta", {});
    }
  }, 180000);

  it("sends the post to the owner when posting fails, instead of losing it", async () => {
    await setSetting("cmo", { autonomy: "full", publishMode: "auto", channels: ["instagram"] });
    Object.assign(process.env, { META_ACCESS_TOKEN: META_TOKEN, META_GRAPH_URL: social.url });
    await setSetting("meta", { instagramUserId: "1789" });
    social.state.igFail = true;
    try {
      const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).png().toBuffer();
      const file = await createFileResource({ title: "P", category: "campaign", trustLevel: "ai_draft", fileName: "p.png", data: png });
      const m = await createMission("A one-off post");
      const db = await getDb();
      const [post] = await db.insert(schema.cmoPosts).values({ missionId: m.id, ref: "P1", title: "Post", format: "image", channels: ["instagram"], caption: "Hi", resourceId: file.id, status: "scheduled" }).returning();
      const before = waSent().length;
      const out = await publish(m, post);
      expect(out.status).toBe("failed");
      expect(out.error).toMatch(/The image could not be downloaded/);
      expect(waSent().slice(before).map((b) => b.type)).toEqual(["text", "image", "text"]);
    } finally {
      delete process.env.META_ACCESS_TOKEN;
      delete process.env.META_GRAPH_URL;
      await setSetting("meta", {});
    }
  });

  it("schedules in local time", () => {
    const base = new Date("2026-11-19T20:00:00Z"); // 01:30 on the 20th in India
    expect(scheduleTime(base, 0, "09:30", 330).toISOString()).toBe("2026-11-20T04:00:00.000Z");
    expect(scheduleTime(base, 1, "19:00", 330).toISOString()).toBe("2026-11-21T13:30:00.000Z");
  });

  it("pauses and resumes where it left off", async () => {
    await setSetting("cmo", { autonomy: "approve_plan" });
    const m = await createMission("Pause test");
    await stepMission(m.id);
    await approvePlan(m.id);
    await setMissionState(m.id, "pause");
    expect(await stepMission(m.id)).toBe(false);
    await setMissionState(m.id, "resume");
    expect((await mission(m.id)).m.status).toBe("producing");
    await setMissionState(m.id, "stop");
  });
});

describe("talking to the CMO on WhatsApp", () => {
  const from = "919876543210";
  let n = 0;
  const text = (t: string) => handleInbound({ from, id: `in-${++n}`, type: "text", text: t });

  it("ignores everyone except the owner, and the same message twice", async () => {
    const db = await getDb();
    const before = (await db.select().from(schema.cmoMissions)).length;
    concierge = { action: "new_goal", goal: "Spam", reply: "ok" };
    await handleInbound({ from: "15550001111", id: "x-1", type: "text", text: "start a goal" });
    expect((await db.select().from(schema.cmoMissions)).length).toBe(before);
    await handleInbound({ from, id: "dup-1", type: "text", text: "start" });
    await handleInbound({ from, id: "dup-1", type: "text", text: "start" });
    expect((await db.select().from(schema.cmoMissions)).length).toBe(before + 1);
  });

  it("starts a goal from a message, takes a plan change, approves with a tap, and saves sent photos", async () => {
    await setSetting("cmo", { autonomy: "approve_plan", publishMode: "whatsapp" });
    concierge = { action: "new_goal", goal: "Grow reach on Instagram", reply: "On it!" };
    await text("bhai plinkmind ki reach badhani hai");
    const db = await getDb();
    const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.goal, "Grow reach on Instagram"));
    expect(m.source).toBe("whatsapp");
    await runUntil(m.id, "awaiting_plan");

    await handleInbound({ from, id: `in-${++n}`, type: "button", buttonId: `plan_change:${m.id}`, title: "Change it" });
    await text("zyada reels chahiye");
    expect((await mission(m.id)).m).toMatchObject({ status: "replanning", feedback: "zyada reels chahiye" });
    await runUntil(m.id, "awaiting_plan");
    expect(prompts.findLast((p) => p.system.includes("Chief Marketing Officer"))!.user).toContain("zyada reels chahiye");

    await handleInbound({ from, id: `in-${++n}`, type: "button", buttonId: `plan_ok:${m.id}`, title: "Approve plan" });
    expect((await mission(m.id)).m.status).not.toBe("awaiting_plan");
    await setMissionState(m.id, "pause");

    await handleInbound({ from, id: `in-${++n}`, type: "media", mediaId: "inbound-media-1", mimeType: "image/jpeg", caption: "our headset" });
    // Re-planning closed the first request and opened a new one; the photo answers the open one.
    const requests = await db.select().from(schema.cmoRequests).where(eq(schema.cmoRequests.missionId, m.id));
    expect(requests.map((r) => r.status).sort()).toEqual(["answered", "closed"]);
    const request = requests.find((r) => r.status === "answered")!;
    const [saved] = await db.select().from(schema.resources).where(eq(schema.resources.id, request.resourceIds[0]));
    expect(saved).toMatchObject({ category: "company", mimeType: "image/jpeg" });
    expect((await getStorage().read(saved.storageKey!)).length).toBeGreaterThan(100);
  }, 120000);

  it("changes how much it asks, from a message", async () => {
    concierge = { action: "set_mode", autonomy: "full", publishMode: "auto", reply: "Done, fully automatic now." };
    await text("ab mujhse mat poocho, sab khud karo");
    expect(await getSetting("cmo", {})).toMatchObject({ autonomy: "full", publishMode: "auto" });
    expect(waSent().at(-1).text.body).toBe("Done, fully automatic now.");
  });

  it("never lets the bot spend: it has no such action", async () => {
    const system = prompts.findLast((p) => p.system.includes("WhatsApp concierge"))!.system;
    expect(system).toMatch(/never spends money/);
    await saveSecret("whatsapp.token", null);
  });
});
