import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getStorage } from "@/lib/storage";
import type { Workspace } from "@/workspace/context";
import type { Db } from "./index";
import * as schema from "./schema";
import { DEFAULT_AGENTS, isOldDefault } from "@/ai/agent-definitions";
import { CASE_STUDIES, COMPANY_PROFILE, WEBSITE } from "./company-facts";
import { moveToPlinkmindTech } from "./upgrades";


/** Only facts supplied by Plinkmind or found on its public website. Nothing invented. */
const STARTING_RESOURCES = [
  {
    title: "Plinkmind company profile",
    category: "company",
    trustLevel: "verified_company",
    pinned: true,
    sourceUrl: WEBSITE,
    textContent: COMPANY_PROFILE,
  },
  {
    title: "Case studies on plinkmind.tech",
    category: "company",
    trustLevel: "verified_company",
    pinned: false,
    sourceUrl: "https://plinkmind.tech/work",
    textContent: CASE_STUDIES,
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

/** The default agents. Outside the owner's workspace their instructions name no company and no XR focus. */
function startingAgents(ws: Workspace) {
  if (ws.owner) return DEFAULT_AGENTS;
  return DEFAULT_AGENTS.map((a) => ({ ...a, systemPrompt: neutralPrompt(a.systemPrompt) }));
}

/** An agent's instructions without Plinkmind or its XR focus, for workspaces that market other companies. */
export function neutralPrompt(prompt: string) {
  return prompt
    .replace(/Plinkmind's/g, "the company's")
    .replace(/Plinkmind/g, "the company")
    .replace(/Explain XR plainly/g, "Explain the product plainly")
    .replace(/\bXR\b/g, "the product");
}

/**
 * Every workspace gets the agents. Only the owner's workspace gets Plinkmind's logo and company files, and the
 * one-time plinkmind.tech correction; a new workspace adds its own company files.
 */
export async function seedDatabase(db: Db, ws: Workspace) {
  const saved = new Map((await db.select({ id: schema.agents.id, systemPrompt: schema.agents.systemPrompt }).from(schema.agents)).map((a) => [a.id, a.systemPrompt]));
  for (const agent of startingAgents(ws)) {
    const prompt = saved.get(agent.id);
    if (prompt === undefined) await db.insert(schema.agents).values(agent).onConflictDoNothing();
    // Agents the owner never edited get the better instructions. Edited ones are left alone.
    else if (prompt !== agent.systemPrompt && isOldDefault(agent.id, prompt)) await db.update(schema.agents).set({ systemPrompt: agent.systemPrompt }).where(eq(schema.agents.id, agent.id));
  }
  if (!ws.owner) return;
  await seedLogo(db);
  await moveToPlinkmindTech(db);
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
