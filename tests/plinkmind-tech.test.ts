// Plinkmind moved from plinkmind.world to plinkmind.tech, and its own work has an XR look of its own.
// Each test file keeps its pictures in its own folder, so deleting them never touches another file's.
import "./helpers/storage";
import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { OWN_SITE } from "@/ads/brand";
import { XR_CREATIVE_PLAYBOOK } from "@/ai/playbook";
import { redrawMarkedPosts } from "@/canva/post";
import { companyContext } from "@/cmo/agents";
import { getDb, schema } from "@/db";
import type { CmoPlan } from "@/db/schema";
import { moveToPlinkmindTech, REDRAW } from "@/db/upgrades";
import { getSetting } from "@/lib/settings";
import { imagePromptSuffix } from "@/media/visual-prompts";
import { createFileResource } from "@/services/resources";

const OLD_TEXT = "Company: Plinkmind\nWebsite: https://www.plinkmind.world/\nProduct: Glamify Mirror.";
const picture = (background: string) => sharp({ create: { width: 1080, height: 1350, channels: 3, background } }).png().toBuffer();

describe("moving to plinkmind.tech", () => {
  let missionId: string;
  const get = async (id: string) => (await (await getDb()).select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, id)))[0];
  const file = async () => (await createFileResource({ title: "CMO post", description: "Made by the AI CMO. Picture from AI Horde.", category: "campaign", trustLevel: "ai_draft", fileName: "post.png", data: await picture("#224466"), createdBy: "cmo" })).id;
  const post = async (fields: Partial<typeof schema.cmoPosts.$inferInsert>) =>
    (await (await getDb()).insert(schema.cmoPosts).values({ missionId, ref: "P1", title: "Glow", format: "image", channels: ["linkedin"], resourceId: await file(), caption: "Book a demo at https://www.plinkmind.world/ or write to dreamer@plinkmind.world", ...fields }).returning())[0];

  beforeAll(async () => {
    const db = await getDb();
    const plan = { summary: "", posts: [], brand: { name: "Plinkmind", site: "plinkmind.world", own: true } } as unknown as CmoPlan;
    missionId = (await db.insert(schema.cmoMissions).values({ goal: "Week", status: "running", plan }).returning())[0].id;
  });
  afterAll(async () => {
    for (const d of [process.env.STORAGE_DIR!, process.env.OUTPUT_DIR!]) await rm(d, { recursive: true, force: true }).catch(() => {});
  });

  it("uses plinkmind.tech for new work", () => {
    expect(OWN_SITE).toBe("plinkmind.tech");
  });

  it("changes saved text and pictures that have not gone out, and leaves sent posts and email addresses alone", async () => {
    const db = await getDb();
    await db.delete(schema.settings).where(eq(schema.settings.key, "upgrade.plinkmind_tech"));
    const [profile] = await db.select().from(schema.resources).where(eq(schema.resources.title, "Plinkmind company profile"));
    await db.update(schema.resources).set({ textContent: OLD_TEXT, sourceUrl: "https://www.plinkmind.world/" }).where(eq(schema.resources.id, profile.id));
    const [edited] = await db.insert(schema.resources).values({ title: "My notes", category: "company", trustLevel: "verified_company", textContent: "See plinkmind.world/work", createdBy: "user" }).returning();

    const waiting = await post({ status: "awaiting_approval", creative: [{ width: 1080, height: 1350, heading: "Train in VR", footer: "plinkmind.world", showLogo: true, backgroundId: null }] });
    const sent = await post({ status: "sent_manual" });
    const held = await post({ status: "scheduled", bufferPosts: { linkedin: { status: "scheduled", channelId: "c1", channelName: "Plinkmind", dueAt: new Date().toISOString(), text: "x", resourceId: "r" } } as never });
    const oldPicture = waiting.resourceId;

    await moveToPlinkmindTech(db);

    const fixed = await get(waiting.id);
    expect(fixed.caption).toBe("Book a demo at https://plinkmind.tech/ or write to dreamer@plinkmind.world");
    expect(fixed.creative[0].footer).toBe("plinkmind.tech");
    expect((await get(sent.id)).caption).toContain("https://www.plinkmind.world/");
    expect((await get(held.id)).caption).toContain("https://www.plinkmind.world/");
    const [mission] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
    expect(mission.plan?.brand?.site).toBe("plinkmind.tech");
    expect((await db.select().from(schema.resources).where(eq(schema.resources.id, edited.id)))[0].textContent).toBe("See plinkmind.tech/work");

    // The untouched starting profile gets the facts from the new website, as a new version.
    const [now] = await db.select().from(schema.resources).where(eq(schema.resources.id, profile.id));
    expect(now.textContent).toContain("AVGC-XR, digital-twin and spatial-computing company");
    expect(now.textContent).not.toMatch(/plinkmind\.world/);
    expect(await db.select().from(schema.resourceVersions).where(eq(schema.resourceVersions.resourceId, profile.id))).toHaveLength(2);

    // The picture with the old address on it is drawn again, and needs a new approval.
    expect(await getSetting(REDRAW, [])).toEqual([waiting.id]);
    expect(await redrawMarkedPosts()).toBe(1);
    const redrawn = await get(waiting.id);
    expect(redrawn.resourceId).not.toBe(oldPicture);
    expect(redrawn.status).toBe("awaiting_approval");
    expect(redrawn.creative).toHaveLength(1);
    expect(await getSetting(REDRAW, [])).toEqual([]);

    // It runs once only.
    await db.update(schema.cmoPosts).set({ caption: "plinkmind.world" }).where(eq(schema.cmoPosts.id, waiting.id));
    await moveToPlinkmindTech(db);
    expect((await get(waiting.id)).caption).toBe("plinkmind.world");
  });
});

describe("Plinkmind's XR look", () => {
  it("is given to the team for Plinkmind's own work only", async () => {
    const db = await getDb();
    const [own] = await db.insert(schema.adProjects).values({ name: "Plinkmind", url: "https://plinkmind.tech/" }).returning();
    const [other] = await db.insert(schema.adProjects).values({ name: "Acme Bakery", url: "https://acme.test/" }).returning();
    expect(await companyContext(own.id)).toContain(XR_CREATIVE_PLAYBOOK);
    const theirs = await companyContext(other.id);
    expect(theirs).not.toContain("realistic futurism");
    expect(theirs).toContain("not for Plinkmind");
  });

  it("asks for realistic pictures with a holographic layer, never text in them", () => {
    expect(imagePromptSuffix(true)).toMatch(/Photorealistic.*holographic/);
    expect(imagePromptSuffix(true)).toMatch(/No text/);
    expect(imagePromptSuffix(false)).not.toMatch(/holographic/);
    expect(XR_CREATIVE_PLAYBOOK).toContain("plinkmind.tech/book");
    expect(XR_CREATIVE_PLAYBOOK).not.toMatch(/plinkmind\.world/);
  });
});
