// Ads projects and their background jobs. Scanning, research and generation take a while, so they run
// in the background while the page shows progress. One job runs per project at a time.
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { scanBrand } from "./brand-scan";
import { generateAds, makeVariations, remixAd } from "./generate";
import { runResearch } from "./research";
import { finishVideoAds } from "./video-ads";
import { agentLog, sayFor } from "./log";
import { nameWorkspaceAfterCompany } from "@/accounts/accounts";
import { currentWorkspace, inBackground } from "@/workspace/context";
import { EMPTY } from "@/instagram/accounts";

const BUSY = ["scanning", "researching", "generating", "launching", "syncing", "studying"];
const store = globalThis as unknown as { __pmAdJobs?: Map<string, Promise<void>> };
const jobs = (store.__pmAdJobs ??= new Map());

export const waitForAdJob = (projectId: string) => jobs.get(projectId);

async function setProject(id: string, fields: Partial<typeof schema.adProjects.$inferInsert>) {
  const db = await getDb();
  const [row] = await db.update(schema.adProjects).set({ ...fields, updatedAt: new Date() }).where(eq(schema.adProjects.id, id)).returning();
  return row;
}

/** Starts work in the background and records how it ended, so a failure is shown instead of lost. */
export function startJob(projectId: string, status: string, work: () => Promise<void>) {
  if (jobs.has(projectId)) throw new ApiError(409, "This project is already working on something. Wait for it to finish.", "BUSY");
  // Held in the workspace until it ends, so the request ending does not let its database close.
  const run = inBackground(async () => {
    await setProject(projectId, { status, error: null });
    try {
      await work();
      await setProject(projectId, { status: "ready" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong.";
      await agentLog(projectId, message, "error").catch(() => {});
      await setProject(projectId, { status: "failed", error: message.slice(0, 500) });
      await logActivity({ level: "error", action: `Ads ${status} failed`, detail: message.slice(0, 300), actor: "ads" });
    }
  }).finally(() => jobs.delete(projectId));
  jobs.set(projectId, run);
}

export async function createProject(url: string, competitors: string[], instagram?: { own: string; references: string[] }, then?: (id: string) => Promise<unknown>) {
  const db = await getDb();
  const host = (() => {
    try {
      return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "");
    } catch {
      throw new ApiError(400, `Enter a website address, such as ${currentWorkspace().owner ? "plinkmind.tech" : "yourcompany.com"}.`, "VALIDATION");
    }
  })();
  const [row] = await db.insert(schema.adProjects).values({ name: host, url, competitorNames: competitors, ...(instagram && (instagram.own || instagram.references.length) ? { instagram: { ...EMPTY, ...instagram } } : {}) }).returning();
  startJob(row.id, "scanning", async () => {
    const brand = await scanBrand(url, sayFor(row.id));
    await setProject(row.id, { brand, name: brand.name || host });
    await agentLog(row.id, `Brand profile ready: ${brand.name}. ${brand.oneLiner}`, "done");
    await nameWorkspaceAfterCompany(currentWorkspace().id, brand.name || host).catch(() => {}); // Only a label.
    await logActivity({ action: "Brand scanned", detail: `${brand.name} from ${brand.url}`, actor: "ads" });
    if (then) {
      await setProject(row.id, { status: "researching" });
      await then(row.id);
    }
  });
  return row;
}

export function startScan(projectId: string, url: string) {
  startJob(projectId, "scanning", async () => {
    const brand = await scanBrand(url, sayFor(projectId));
    await setProject(projectId, { brand, url, name: brand.name });
    await agentLog(projectId, `Brand profile updated: ${brand.name}`, "done");
  });
}

/** Only the market research. "startAnalysis" in src/market/analyse.ts does everything. */
export async function startResearch(projectId: string, competitors?: string[]) {
  const db = await getDb();
  const [p] = await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, projectId));
  if (!p) throw new ApiError(404, "Ads project not found.", "NOT_FOUND");
  if (!p.brand) throw new ApiError(400, "Scan the brand's website first.", "NO_BRAND");
  const names = competitors ?? p.competitorNames;
  if (competitors) await setProject(projectId, { competitorNames: competitors });
  startJob(projectId, "researching", async () => {
    const research = await runResearch(p.brand!, names, sayFor(projectId));
    await agentLog(projectId, `Research done: ${research.personas.length} audience(s), ${research.angles.length} angle(s), ${research.competitorAds.length} competitor ad(s)`, "done");
    await setProject(projectId, { research, competitorNames: research.competitors.map((c) => c.name) });
    await logActivity({ action: "Ad research finished", detail: `${p.name}: ${research.personas.length} audiences, ${research.competitorAds.length} competitor ads`, actor: "ads" });
  });
}

/** Video ads are filmed and rendered in the same job, so what Ember hands over is finished. */
const finish = (projectId: string, ads: { id: string }[]) => finishVideoAds(ads.map((a) => a.id), sayFor(projectId));

export function startGenerate(projectId: string, opts: Parameters<typeof generateAds>[1]) {
  startJob(projectId, "generating", async () => {
    await finish(projectId, await generateAds(projectId, opts));
  });
}

export function startRemix(projectId: string, opts: Parameters<typeof remixAd>[1]) {
  startJob(projectId, "generating", async () => {
    await finish(projectId, await remixAd(projectId, opts));
  });
}

export function startVariations(projectId: string, adId: string, count: number, useAiImages: boolean) {
  startJob(projectId, "generating", async () => {
    await finish(projectId, await makeVariations(adId, count, useAiImages));
  });
}

/** Marks work that was interrupted by a restart as failed, so the page does not wait forever. */
export async function recoverAdProjects() {
  const db = await getDb();
  const rows = await db.select({ id: schema.adProjects.id, status: schema.adProjects.status }).from(schema.adProjects);
  for (const r of rows) {
    if (BUSY.includes(r.status) && !jobs.has(r.id)) await setProject(r.id, { status: "failed", error: "Stopped when the server restarted. Try again." });
  }
}

export async function listProjects() {
  await recoverAdProjects();
  const db = await getDb();
  return db.select().from(schema.adProjects).orderBy(desc(schema.adProjects.updatedAt));
}
