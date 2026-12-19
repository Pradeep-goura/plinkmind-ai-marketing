// Gives every empty scene of a storyboard real footage, without anyone clicking per scene:
// 1. an AI clip from the video provider (main, then backup), for as many scenes as the daily limit allows,
// 2. free stock video from Pexels or Pixabay for any scene the AI could not fill in time.
// Scenes that still have nothing keep their still picture, so a render always works.
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { inBackground } from "@/workspace/context";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { firstReadyVideo, getLimits, VIDEO_PRESETS } from "@/lib/settings";
import { startClip } from "./ai-clips";
import { fillWithStock, stockSource } from "./stock";

export type FootageResult = {
  /** Scene numbers (0-based) that got an AI clip. */
  ai: number[];
  /** Scene numbers that got stock video. */
  stock: number[];
  /** Scene numbers that still have no footage and will use their still picture. */
  empty: number[];
  notes: string[];
};

const pollEvery = () => Number(process.env.AUTO_FOOTAGE_POLL_MS) || 5000;
const DEFAULT_WAIT_MS = 15 * 60 * 1000;

const store = globalThis as unknown as { __pmFootage?: Map<string, Promise<FootageResult>> };
const running = (store.__pmFootage ??= new Map());

/** Whether footage is being made for this project right now. */
export const footageRunning = (projectId: string) => running.has(projectId);
export const waitForFootage = (projectId: string) => running.get(projectId);

async function loadProject(projectId: string) {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, projectId));
  return project;
}

const hasClip = (project: Awaited<ReturnType<typeof loadProject>>, i: number) => Boolean(project?.plan?.scenes[i]?.clipResourceId);

export async function makeFootage(projectId: string, opts: { maxWaitMs?: number; say?: (text: string) => Promise<unknown>; stock?: boolean } = {}): Promise<FootageResult> {
  const say = opts.say ?? (async () => {});
  const db = await getDb();
  const project = await loadProject(projectId);
  if (!project?.plan) throw new ApiError(404, "Video project not found.", "NOT_FOUND");
  const empty = project.plan.scenes.flatMap((s, i) => (s.clipResourceId ? [] : [i]));
  const notes: string[] = [];
  if (!empty.length) return { ai: [], stock: [], empty: [], notes };

  // 1. AI clips, all started at once so they are made side by side.
  const [first, limits] = await Promise.all([firstReadyVideo(), getLimits()]);
  const provider = first.cfg.problem ? null : first.cfg;
  const started: number[] = [];
  if (!provider) {
    notes.push("No AI video provider is set up, so stock video was used.");
  } else if (limits.maxAiClipsPerDay <= 0) {
    notes.push("AI clips are turned off (the daily limit is 0), so stock video was used.");
  } else {
    for (const i of empty) {
      try {
        await startClip({ projectId, sceneIndex: i, useSceneImage: true, auto: true });
        started.push(i);
      } catch (err) {
        const message = err instanceof Error ? err.message : "The clip could not be started.";
        notes.push(`Scene ${i + 1}: ${message}`);
        // The daily limit or a wrong key will not change for the next scene.
        if (err instanceof ApiError && ["CLIP_LIMIT", "VIDEO_NOT_CONFIGURED"].includes(err.code ?? "")) break;
      }
    }
  }

  if (started.length) {
    const waitMs = opts.maxWaitMs ?? DEFAULT_WAIT_MS;
    await say(`Asked ${VIDEO_PRESETS[provider!.provider!].name} for ${started.length} AI clip${started.length > 1 ? "s" : ""}. Waiting up to ${Math.round(waitMs / 60000)} minutes; stock video fills in for any that are late.`);
    const deadline = Date.now() + waitMs;
    for (;;) {
      const now = await loadProject(projectId);
      const generating = await db
        .select({ sceneIndex: schema.videoClips.sceneIndex })
        .from(schema.videoClips)
        .where(and(eq(schema.videoClips.projectId, projectId), eq(schema.videoClips.status, "generating")));
      const waiting = started.filter((i) => !hasClip(now, i) && generating.some((c) => c.sceneIndex === i));
      if (!waiting.length || Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, pollEvery()));
    }
  }

  const afterAi = await loadProject(projectId);
  const ai = started.filter((i) => hasClip(afterAi, i));
  const missing = empty.filter((i) => !hasClip(afterAi, i));
  if (started.length && ai.length < started.length) {
    const failed = await db.select().from(schema.videoClips).where(and(eq(schema.videoClips.projectId, projectId), eq(schema.videoClips.status, "failed")));
    const reason = failed.find((c) => started.includes(c.sceneIndex) && c.error)?.error;
    notes.push(`${started.length - ai.length} AI clip${started.length - ai.length > 1 ? "s were" : " was"} not ready in time${reason ? `: ${reason}` : ""}.`);
  }

  // 2. Free stock video for whatever is still empty.
  let stock: number[] = [];
  if (missing.length && opts.stock !== false) {
    if (await stockSource()) {
      try {
        const r = await fillWithStock(projectId, missing);
        stock = r.filled.map((n) => n - 1);
        if (r.missed.length) notes.push(`No matching stock video for scene ${r.missed.join(", ")}.`);
      } catch (err) {
        notes.push(`Stock video: ${err instanceof Error ? err.message : "could not be used."}`);
      }
    } else {
      notes.push("Add a free Pexels or Pixabay key in Settings so empty scenes get real stock video.");
    }
  }

  const final = await loadProject(projectId);
  const result = { ai, stock, empty: empty.filter((i) => !hasClip(final, i)), notes };
  await logActivity({ action: "Footage made", detail: `${project.title}: ${ai.length} AI clips, ${stock.length} stock clips, ${result.empty.length} stills`, actor: "video" });
  return result;
}

/** Runs makeFootage in the background, once per project at a time. */
export function startFootage(projectId: string, opts: { maxWaitMs?: number } = {}) {
  const existing = running.get(projectId);
  if (existing) return existing;
  // Held in the workspace until it ends, so the request ending does not let its database close.
  const job = inBackground(() =>
    makeFootage(projectId, opts).catch(async (err) => {
      const message = err instanceof Error ? err.message : "Footage could not be made.";
      await logActivity({ level: "error", action: "Footage failed", detail: message.slice(0, 300), actor: "video" });
      return { ai: [], stock: [], empty: [], notes: [message] } as FootageResult;
    }),
  ).finally(() => running.delete(projectId));
  running.set(projectId, job);
  return job;
}
