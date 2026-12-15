import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getStorage } from "@/lib/storage";
import type { Db } from "./index";
import * as schema from "./schema";
import { DEFAULT_AGENTS, isOldDefault } from "@/ai/agent-definitions";

const WEBSITE = "https://www.plinkmind.world/";

/** Only facts supplied by Plinkmind or found on its public website. Nothing invented. */
const STARTING_RESOURCES = [
  {
    title: "Plinkmind company profile",
    category: "company",
    trustLevel: "verified_company",
    pinned: true,
    sourceUrl: WEBSITE,
    textContent: `Company: Plinkmind
Website: ${WEBSITE}
Positioning: Building Realities in AR and VR.
Brand identity: We are XR Optimizers.
Tagline from the website: "Nothing is useless, but rare indeed is one who is a resource optimiser."

Product: Glamify Mirror (XR-Mirror), a web-based AR beauty tool with face tracking (lips and eyes), nail tracking, hair tracking, voice control, gesture control and an AI assistant.

Services: custom AR/VR app development, 360-degree virtual tours for marketing, digital twin and simulation testing for manufacturing, defence VR training with computer vision, educational XR modules.

Sectors: Education, Healthcare, Retail/Lifestyle/Experience, Real Estate and Horticulture, Tourism, Defence.
Social channels listed on the website: LinkedIn, Instagram, Facebook, YouTube.`,
  },
  {
    title: "Project names on the website (confirm before using as proof)",
    category: "company",
    trustLevel: "unverified_assumption",
    pinned: false,
    sourceUrl: WEBSITE,
    textContent: `The website names: hospitality tech work with Park Inn by Radisson; holographic displays for IITM Pravartak; VR training for JCB heavy machinery; an "AI Hackathon winner" award in Category B for a personalised learning platform.
These were read from the website, and results or permissions have not been confirmed. Do not use them as case studies, client logos or measured outcomes until a person confirms them and changes this resource to verified company information.`,
  },
  {
    title: "Brand voice and messaging rules",
    category: "brand",
    trustLevel: "approved_brand",
    pinned: true,
    sourceUrl: null,
    textContent: `Voice: credible, practical and clear. Explain XR in plain language for business readers.
Emphasize practical applications and real project evidence.
Never use unsupported claims, exaggerated promises, invented statistics, invented testimonials, client logos without permission, or generic AI-sounding language.
Marketing only: no cold-sales outreach, negotiation or deal closing.
The official logo is in the library as "Plinkmind logo". Brand colors and typography have not been added yet. Do not guess them.`,
  },
];

/** Adds the official logo to the library, once. Also runs for databases created before the logo existed. */
async function seedLogo(db: Db) {
  const done = await db.select().from(schema.settings).where(eq(schema.settings.key, "seeded_logo"));
  if (done.length) return;
  const file = await readFile(path.join(process.cwd(), "public", "brand", "plinkmind-logo-original.png")).catch(() => null);
  if (!file) return;
  const storageKey = await getStorage().save(file, "png");
  const [row] = await db
    .insert(schema.resources)
    .values({ title: "Plinkmind logo", description: "Official Plinkmind logo mark.", category: "brand", trustLevel: "approved_brand", mimeType: "image/png", originalName: "plinkmind-logo.png", sizeBytes: file.length, storageKey, createdBy: "setup" })
    .returning();
  await db.insert(schema.resourceVersions).values({ resourceId: row.id, version: 1, title: row.title, trustLevel: row.trustLevel, mimeType: row.mimeType, originalName: row.originalName, sizeBytes: row.sizeBytes, storageKey, note: "Starting version", createdBy: "setup" });
  // Corrects the older note only if nobody has edited it.
  const OLD_NOTE = "Logo files, brand colors and typography have not been added yet. Upload them to the Shared Resource Library. Do not guess them.";
  const NEW_NOTE = 'The official logo is in the library as "Plinkmind logo". Brand colors and typography have not been added yet. Do not guess them.';
  await db.execute(sql`update resources set text_content = replace(text_content, ${OLD_NOTE}, ${NEW_NOTE}) where title = 'Brand voice and messaging rules'`);
  await db.insert(schema.settings).values({ key: "seeded_logo", value: true }).onConflictDoNothing();
}

export async function seedDatabase(db: Db) {
  const saved = new Map((await db.select({ id: schema.agents.id, systemPrompt: schema.agents.systemPrompt }).from(schema.agents)).map((a) => [a.id, a.systemPrompt]));
  for (const agent of DEFAULT_AGENTS) {
    const prompt = saved.get(agent.id);
    if (prompt === undefined) await db.insert(schema.agents).values(agent).onConflictDoNothing();
    // Agents the owner never edited get the better instructions. Edited ones are left alone.
    else if (prompt !== agent.systemPrompt && isOldDefault(agent.id, prompt)) await db.update(schema.agents).set({ systemPrompt: agent.systemPrompt }).where(eq(schema.agents.id, agent.id));
  }
  await seedLogo(db);
  const done = await db.select().from(schema.settings).where(eq(schema.settings.key, "seeded_v1"));
  if (done.length) return;
  for (const r of STARTING_RESOURCES) {
    const [row] = await db
      .insert(schema.resources)
      .values({ ...r, description: "Starting information. Edit it if anything is out of date.", mimeType: "text/plain", createdBy: "setup", extractionStatus: "extracted" })
      .returning();
    await db.insert(schema.resourceVersions).values({
      resourceId: row.id,
      version: 1,
      title: row.title,
      trustLevel: row.trustLevel,
      textContent: row.textContent,
      note: "Starting version",
      createdBy: "setup",
    });
  }
  await db.insert(schema.settings).values({ key: "seeded_v1", value: true }).onConflictDoNothing();
}

/** Work cannot continue across a server restart, so it is marked for a controlled retry. */
export async function recoverInterruptedWork(db: Db) {
  const message = "Stopped because the server restarted. Retry to continue.";
  const stuck = await db
    .update(schema.tasks)
    .set({ status: "FAILED", error: message, finishedAt: sql`now()` })
    .where(inArray(schema.tasks.status, ["RUNNING", "REVIEW"]))
    .returning({ id: schema.tasks.id });
  await db
    .update(schema.workflows)
    .set({ status: "FAILED", error: message, finishedAt: sql`now()` })
    .where(inArray(schema.workflows.status, ["PENDING", "RUNNING"]));
  await db
    .update(schema.videoProjects)
    .set({ status: "failed", error: message })
    .where(and(inArray(schema.videoProjects.status, ["planning", "rendering"])));
  return stuck.length;
}
