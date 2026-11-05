// Real video assembly with ffmpeg. A provider takes a finished plan and produces an MP4 file.
// To add an AI video service later, implement VideoRenderer for it and register it here.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { logActivity } from "@/lib/activity";
import { getSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { createFileResource } from "@/services/resources";
import { renderCreative } from "./template-creative";

const run = promisify(execFile);

export const VIDEO_FORMATS: Record<string, { label: string; width: number; height: number }> = {
  vertical: { label: "Reel or Short, 9:16", width: 1080, height: 1920 },
  square: { label: "Square, 1:1", width: 1080, height: 1080 },
  horizontal: { label: "YouTube, 16:9", width: 1920, height: 1080 },
};

export async function findFfmpeg(): Promise<string | null> {
  const candidates: string[] = [];
  if (process.env.FFMPEG_PATH?.trim()) candidates.push(process.env.FFMPEG_PATH.trim());
  try {
    const bundled = (await import("ffmpeg-static")).default as unknown as string | null;
    if (bundled) candidates.push(bundled);
  } catch {
    /* The optional bundled copy is not installed. */
  }
  candidates.push("ffmpeg");
  for (const candidate of candidates) {
    try {
      await run(candidate, ["-version"], { timeout: 10000 });
      return candidate;
    } catch {
      /* Try the next location. */
    }
  }
  return null;
}

export function buildSrt(scenes: { durationSec: number; voiceover: string; onScreenText: string }[]) {
  const stamp = (seconds: number) => {
    const ms = Math.round(seconds * 1000);
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  };
  let t = 0;
  const lines: string[] = [];
  scenes.forEach((s, i) => {
    const text = s.voiceover || s.onScreenText;
    if (text) lines.push(`${lines.length ? "\n" : ""}${i + 1}\n${stamp(t)} --> ${stamp(t + s.durationSec)}\n${text}\n`);
    t += s.durationSec;
  });
  return lines.join("");
}

export async function renderVideoFile(opts: {
  scenes: { durationSec: number; onScreenText: string; visual?: string; background?: Buffer | null }[];
  format: string;
  audioPath?: string | null;
  primaryColor?: string;
  inkColor?: string;
}): Promise<Buffer> {
  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) throw new Error("ffmpeg was not found. Run `npm install`, or set FFMPEG_PATH.");
  const { width, height } = VIDEO_FORMATS[opts.format] ?? VIDEO_FORMATS.vertical;
  const dir = await mkdtemp(path.join(os.tmpdir(), "pm-video-"));
  try {
    const args: string[] = ["-y"];
    let total = 0;
    for (const [i, scene] of opts.scenes.entries()) {
      const png = await renderCreative({ width, height, heading: scene.onScreenText || " ", background: scene.background, primaryColor: opts.primaryColor, inkColor: opts.inkColor, showLogo: true });
      const file = path.join(dir, `scene-${i}.png`);
      await writeFile(file, png);
      args.push("-loop", "1", "-framerate", "30", "-t", String(scene.durationSec), "-i", file);
      total += scene.durationSec;
    }
    const n = opts.scenes.length;
    if (opts.audioPath) args.push("-i", opts.audioPath);
    else args.push("-f", "lavfi", "-t", String(total), "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
    const filters = opts.scenes.map((s, i) => {
      const fade = Math.min(0.3, s.durationSec / 4);
      return `[${i}:v]fade=t=in:st=0:d=${fade},fade=t=out:st=${(s.durationSec - fade).toFixed(2)}:d=${fade},format=yuv420p,setsar=1[v${i}]`;
    });
    const concat = `${opts.scenes.map((_, i) => `[v${i}]`).join("")}concat=n=${n}:v=1:a=0[video]`;
    const output = path.join(dir, "output.mp4");
    args.push(
      "-filter_complex", [...filters, concat].join(";"),
      "-map", "[video]", "-map", `${n}:a`,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k",
      "-t", String(total), "-movflags", "+faststart", output,
    );
    await run(ffmpeg, args, { timeout: 300000, maxBuffer: 1024 * 1024 * 20 });
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function resourceFile(id: string | null | undefined) {
  if (!id) return null;
  const db = await getDb();
  const [row] = await db.select().from(schema.resources).where(eq(schema.resources.id, id));
  return row?.storageKey ? row : null;
}

const activeRenders = new Set<string>();

/** Runs a render in the background. The project shows "rendered" only after a real file is saved. */
export async function startRender(projectId: string) {
  if (activeRenders.has(projectId)) return;
  activeRenders.add(projectId);
  const db = await getDb();
  await db.update(schema.videoProjects).set({ status: "rendering", error: null, updatedAt: new Date() }).where(eq(schema.videoProjects.id, projectId));
  const job = (async () => {
    const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, projectId));
    if (!project?.plan) throw new Error("This project has no storyboard yet.");
    const brand = await getSetting<{ primary?: string; ink?: string }>("brand", {});
    const storage = getStorage();
    const scenes = await Promise.all(
      project.plan.scenes.map(async (scene) => {
        const image = await resourceFile(scene.imageResourceId);
        return { ...scene, background: image ? await storage.read(image.storageKey!) : null };
      }),
    );
    const audio = await resourceFile(project.audioResourceId);
    const data = await renderVideoFile({ scenes, format: project.format, audioPath: audio ? storage.localPath(audio.storageKey!) : null, primaryColor: brand.primary, inkColor: brand.ink });
    const resource = await createFileResource({
      title: `${project.title} (rendered video)`,
      description: audio ? "Rendered from the storyboard with the selected audio." : "Rendered from the storyboard. Silent: no voice-over audio was selected.",
      category: "content",
      trustLevel: "ai_draft",
      fileName: `${project.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "video"}.mp4`,
      data,
      campaignId: project.campaignId,
      createdBy: "video",
    });
    await db.update(schema.videoProjects).set({ status: "rendered", outputResourceId: resource.id, error: null, updatedAt: new Date() }).where(eq(schema.videoProjects.id, projectId));
    await logActivity({ action: "Video rendered", detail: `${project.title}, ${(data.length / 1048576).toFixed(1)} MB`, actor: "video" });
  })();
  const finished = job
    .catch(async (err) => {
      const message = err instanceof Error ? err.message.slice(-400) : "The render failed.";
      await db.update(schema.videoProjects).set({ status: "failed", error: message, updatedAt: new Date() }).where(eq(schema.videoProjects.id, projectId));
      await logActivity({ level: "error", action: "Video render failed", detail: message, actor: "video" });
    })
    .finally(() => activeRenders.delete(projectId));
  renders.set(projectId, finished);
}

const renders = new Map<string, Promise<void>>();
export const waitForRender = (id: string) => renders.get(id);
