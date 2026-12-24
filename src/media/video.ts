import sharp from "sharp";
// Real video assembly with ffmpeg. A provider takes a finished plan and produces an MP4 file.
// To add an AI video service later, implement VideoRenderer for it and register it here.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { and, eq, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { BrandLook, CreativeStyle } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { brandLook } from "@/ads/brand";
import { getSetting } from "@/lib/settings";
import { currentWorkspace, inBackground } from "@/workspace/context";
import { getStorage } from "@/lib/storage";
import { createFileResource } from "@/services/resources";
import { captionStrip, captionStripHeight, type Caption } from "./captions";
import { renderCreative } from "./template-creative";
import { speak, voiceForProject, voiceTrack, type Voice } from "./voice";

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

/**
 * Gives a still picture movement: a slow zoom in or out with a gentle pan, different for each scene.
 * Everything runs in ffmpeg on this server, so it needs no API and has no limits.
 */
export function motionFilter(i: number, width: number, height: number, durationSec: number) {
  const zoomIn = i % 2 === 0;
  const z = (expr: string) => `trunc(${expr}*(${zoomIn ? "1" : "1.12"}${zoomIn ? "+" : "-"}0.12*t/${durationSec})/2)*2`;
  const pan = [0.7, -0.7, 0, 0.5][i % 4];
  return [
    `scale=w='${z(String(width))}':h='${z(String(height))}':eval=frame`,
    `crop=${width}:${height}:x='(iw-${width})/2*(1+${pan}*t/${durationSec})':y='(ih-${height})/2*(1-${pan / 2}*t/${durationSec})'`,
  ].join(",");
}

/** Text and logo fade in and rise into place over the first half second. */
const TEXT_IN = `format=rgba,fade=t=in:st=0.1:d=0.45:alpha=1`;
const TEXT_RISE = `y='70*pow(max(0,1-t/0.6),2)'`;

/** Seconds of quiet before and after a spoken line in its scene. */
const LEAD = 0.2;
const TAIL = 0.35;

/** Draws every caption once and writes the list that tells ffmpeg when to show it. */
async function captionList(captions: Caption[], total: number, width: number, height: number, dir: string) {
  await writeFile(path.join(dir, "caption-none.png"), await captionStrip("", width, height));
  const lines = ["ffconcat version 1.0"];
  let at = 0;
  const show = (file: string, until: number) => {
    if (until - at < 0.001) return;
    lines.push(`file ${file}`, `duration ${(until - at).toFixed(3)}`);
    at = until;
  };
  for (const [i, c] of captions.entries()) {
    show("caption-none.png", c.start);
    await writeFile(path.join(dir, `caption-${i}.png`), await captionStrip(c.text, width, height));
    show(`caption-${i}.png`, c.end);
  }
  show("caption-none.png", total);
  lines.push("file caption-none.png");
  const file = path.join(dir, "captions.ffconcat");
  await writeFile(file, lines.join("\n"));
  return file;
}

export async function renderVideoFile(opts: {
  scenes: { durationSec: number; onScreenText: string; voiceover?: string; visual?: string; background?: Buffer | null; clipPath?: string | null }[];
  format: string;
  audioPath?: string | null;
  /** Speaks each scene's voiceover. A scene gets longer when its line needs more time. */
  voice?: Voice | null;
  /** Receives the captions that were drawn, with their times in the finished video. */
  onCaptions?: (captions: Caption[]) => void;
  badge?: string;
  primaryColor?: string;
  inkColor?: string;
  /** Another company's name, shown instead of the Plinkmind logo. */
  brandName?: string;
  /** How the on-screen text is set. Without it, the first design is used. */
  style?: CreativeStyle;
  /** Whether the Plinkmind logo goes on the text layer. By default only in the owner's workspace, with no other company named. */
  showLogo?: boolean;
}): Promise<Buffer> {
  const showLogo = opts.showLogo ?? (!opts.brandName && currentWorkspace().owner);
  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) throw new Error("ffmpeg was not found. Run `npm install`, or set FFMPEG_PATH.");
  const { width, height } = VIDEO_FORMATS[opts.format] ?? VIDEO_FORMATS.vertical;
  const dir = await mkdtemp(path.join(os.tmpdir(), "pm-video-"));
  try {
    const spoken = opts.voice ? await speak(opts.scenes.map((s) => s.voiceover ?? ""), opts.voice) : [];
    const scenes = opts.scenes.map((s, i) => ({ ...s, durationSec: spoken[i] ? Math.max(s.durationSec, Number((LEAD + spoken[i]!.seconds + TAIL).toFixed(2))) : s.durationSec }));
    const starts = scenes.map((_, i) => scenes.slice(0, i).reduce((n, s) => n + s.durationSec, 0));
    const hasVoice = spoken.some(Boolean);
    const captions = spoken.flatMap((line, i) => (line?.captions ?? []).map((c) => ({ ...c, start: starts[i] + LEAD + c.start, end: starts[i] + LEAD + c.end })));
    opts.onCaptions?.(captions);
    const args: string[] = ["-y"];
    let total = 0;
    // Inputs are numbered in the order they are added. A clip scene adds two: the footage, then its text layer.
    let input = 0;
    const filters: string[] = [];
    for (const [i, scene] of scenes.entries()) {
      const fade = Math.min(0.3, scene.durationSec / 4);
      // The first frame is the picture people see before they press play, so the video does not start from black.
      const fades = `${i === 0 ? "" : `fade=t=in:st=0:d=${fade},`}fade=t=out:st=${(scene.durationSec - fade).toFixed(2)}:d=${fade}`;
      if (scene.clipPath) {
        const overlay = await renderCreative({ width, height, heading: scene.onScreenText || " ", primaryColor: opts.primaryColor, inkColor: opts.inkColor, showLogo, footer: opts.brandName, overlayOnly: true, badge: opts.badge, style: opts.style });
        const overlayFile = path.join(dir, `overlay-${i}.png`);
        await writeFile(overlayFile, overlay);
        // A short clip loops to fill its scene. Footage of another shape is cropped to fill the frame.
        args.push("-stream_loop", "-1", "-t", String(scene.durationSec), "-i", scene.clipPath);
        args.push("-loop", "1", "-framerate", "30", "-t", String(scene.durationSec), "-i", overlayFile);
        filters.push(
          `[${input}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=30,setsar=1[base${i}]`,
          `[${input + 1}:v]${TEXT_IN}[text${i}]`,
          `[base${i}][text${i}]overlay=x=0:${TEXT_RISE}:shortest=1,${fades},format=yuv420p,setsar=1[v${i}]`,
        );
        input += 2;
      } else {
        // A still scene is two layers: the picture, which slowly moves, and the text, which animates in on top.
        const picture = scene.background
          ? await sharp(scene.background).resize(width, height, { fit: "cover" }).png().toBuffer()
          : await renderCreative({ width, height, heading: "", primaryColor: opts.primaryColor, inkColor: opts.inkColor });
        const text = await renderCreative({ width, height, heading: scene.onScreenText || " ", primaryColor: opts.primaryColor, inkColor: opts.inkColor, showLogo, footer: opts.brandName, overlayOnly: true, badge: opts.badge, style: opts.style });
        const pictureFile = path.join(dir, `scene-${i}.png`);
        const textFile = path.join(dir, `text-${i}.png`);
        await writeFile(pictureFile, picture);
        await writeFile(textFile, text);
        args.push("-loop", "1", "-framerate", "30", "-t", String(scene.durationSec), "-i", pictureFile);
        args.push("-loop", "1", "-framerate", "30", "-t", String(scene.durationSec), "-i", textFile);
        filters.push(
          `[${input}:v]${motionFilter(i, width, height, scene.durationSec)},fps=30,setsar=1[base${i}]`,
          `[${input + 1}:v]${TEXT_IN}[text${i}]`,
          `[base${i}][text${i}]overlay=x=0:${TEXT_RISE}:shortest=1,${fades},format=yuv420p,setsar=1[v${i}]`,
        );
        input += 2;
      }
      total += scene.durationSec;
    }
    const n = scenes.length;
    const audioInput = input;
    if (hasVoice) {
      const voiceFile = path.join(dir, "voice.wav");
      await writeFile(voiceFile, voiceTrack(spoken.flatMap((line, i) => (line ? [{ start: starts[i] + LEAD, pcm: line.pcm }] : [])), total));
      args.push("-i", voiceFile);
      // Chosen audio plays quietly under the voice, and repeats if it is shorter than the video.
      if (opts.audioPath) args.push("-stream_loop", "-1", "-i", opts.audioPath);
    } else if (opts.audioPath) args.push("-i", opts.audioPath);
    else args.push("-f", "lavfi", "-t", String(total), "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
    const concat = `${opts.scenes.map((_, i) => `[v${i}]`).join("")}concat=n=${n}:v=1:a=0[${captions.length ? "scenes" : "video"}]`;
    const last: string[] = [];
    if (captions.length) {
      const list = await captionList(captions, total, width, height, dir);
      args.push("-f", "concat", "-safe", "0", "-i", list);
      const captionInput = audioInput + (hasVoice && opts.audioPath ? 2 : 1);
      // Above the headline, and clear of the buttons that Reels and Shorts draw at the bottom.
      const y = Math.round(height * (height > width ? 0.5 : 0.4) - captionStripHeight(width, height) / 2);
      last.push(`[${captionInput}:v]format=rgba,fps=30[captions]`, `[scenes][captions]overlay=x=0:y=${y}:eof_action=pass,format=yuv420p[video]`);
    }
    if (hasVoice) {
      const level = "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100,aformat=channel_layouts=stereo";
      last.push(opts.audioPath
        ? `[${audioInput}:a]${level}[speech];[${audioInput + 1}:a]aresample=44100,aformat=channel_layouts=stereo,volume=0.12[music];[speech][music]amix=inputs=2:duration=first:normalize=0[audio]`
        : `[${audioInput}:a]${level}[audio]`);
    }
    const output = path.join(dir, "output.mp4");
    args.push(
      "-filter_complex", [...filters, concat, ...last].join(";"),
      "-map", "[video]", "-map", hasVoice ? "[audio]" : `${audioInput}:a`,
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

/**
 * The name and logo a storyboard's video carries. A plan with no company (Video Studio) is the workspace's own:
 * Plinkmind's logo in the owner's workspace, the workspace's name everywhere else.
 */
export function videoBrand(plan: { brand?: BrandLook | null }) {
  const look = plan.brand ?? brandLook(null);
  return { brandName: look.own ? undefined : look.name, showLogo: look.own };
}

/** Runs a render in the background. The project shows "rendered" only after a real file is saved. */
export async function startRender(projectId: string) {
  if (activeRenders.has(projectId)) return;
  activeRenders.add(projectId);
  const db = await getDb();
  await db.update(schema.videoProjects).set({ status: "rendering", error: null, updatedAt: new Date() }).where(eq(schema.videoProjects.id, projectId));
  const job = async () => {
    const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, projectId));
    if (!project?.plan) throw new Error("This project has no storyboard yet.");
    const look = videoBrand(project.plan);
    const other = project.plan.brand && !project.plan.brand.own ? project.plan.brand : null;
    const brand = other ?? (await getSetting<{ primary?: string; ink?: string }>("brand", {}));
    const storage = getStorage();
    const scenes = await Promise.all(
      project.plan.scenes.map(async (scene) => {
        // Footage wins over a still image. A missing or non-video file falls back to the still.
        const clip = await resourceFile(scene.clipResourceId);
        if (clip?.mimeType?.startsWith("video/")) return { ...scene, background: null, clipPath: storage.localPath(clip.storageKey!) };
        const image = await resourceFile(scene.imageResourceId);
        return { ...scene, background: image ? await storage.read(image.storageKey!) : null, clipPath: null };
      }),
    );
    const audio = await resourceFile(project.audioResourceId);
    const voice = await voiceForProject(project);
    let captions: Caption[] = [];
    const data = await renderVideoFile({ voice, onCaptions: (c) => (captions = c), scenes, format: project.format, audioPath: audio ? storage.localPath(audio.storageKey!) : null, primaryColor: brand.primary, inkColor: brand.ink, brandName: look.brandName, showLogo: look.showLogo, badge: project.plan.aiDisclosure ? "AI-generated" : undefined, style: project.plan.style });
    const resource = await createFileResource({
      title: `${project.title} (rendered video)`,
      description: `${captions.length ? `Rendered from the storyboard with the AI voice ${voice!.label}, and captions.` : audio ? "Rendered from the storyboard with the selected audio." : "Rendered from the storyboard. Silent: no voice-over."}${scenes.some((s) => s.clipPath) ? " Includes video clips." : ""}`,
      category: "content",
      trustLevel: "ai_draft",
      fileName: `${project.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "video"}.mp4`,
      data,
      campaignId: project.campaignId,
      createdBy: "video",
    });
    await db.update(schema.videoProjects).set({ status: "rendered", captions, outputResourceId: resource.id, error: null, updatedAt: new Date() }).where(eq(schema.videoProjects.id, projectId));
    // The CMO post or ad made from this video shows the newest file. A published post keeps the one that went out.
    await db.update(schema.cmoPosts).set({ resourceId: resource.id }).where(and(eq(schema.cmoPosts.videoProjectId, projectId), ne(schema.cmoPosts.status, "published")));
    await db.update(schema.ads).set({ resourceId: resource.id, updatedAt: new Date() }).where(eq(schema.ads.videoProjectId, projectId));
    await logActivity({ action: "Video rendered", detail: `${project.title}, ${(data.length / 1048576).toFixed(1)} MB`, actor: "video" });
  };
  // Held in the workspace until it ends, so the request ending does not let its database close.
  const finished = inBackground(() =>
    job().catch(async (err) => {
      const message = err instanceof Error ? err.message.slice(-400) : "The render failed.";
      await db.update(schema.videoProjects).set({ status: "failed", error: message, updatedAt: new Date() }).where(eq(schema.videoProjects.id, projectId));
      await logActivity({ level: "error", action: "Video render failed", detail: message, actor: "video" });
    }),
  ).finally(() => activeRenders.delete(projectId));
  renders.set(projectId, finished);
}

const renders = new Map<string, Promise<void>>();
export const waitForRender = (id: string) => renders.get(id);
