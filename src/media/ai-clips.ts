// Generates AI clips for storyboard scenes. A clip is saved to the library, then used by the renderer.
// Nothing is generated without a person asking, because a clip can cost money.
import { and, desc, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { inBackground } from "@/workspace/context";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { requireFlag } from "@/lib/flags";
import { getLimits, getVideoConfig, getVideoSlots, slotNumber, videoSlotLabel, VIDEO_PRESETS, type VideoConfig, type VideoSlot } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { createFileResource } from "@/services/resources";
import { footageRunning } from "./auto-footage";
import { startRender, waitForRender } from "./video";
import { supportsStartImage, videoProvider, VideoProviderError, type ClipJob, type ClipRequest } from "./ai-video";

type ClipRow = typeof schema.videoClips.$inferSelect;

const ASPECT: Record<string, ClipRequest["aspectRatio"]> = { vertical: "9:16", horizontal: "16:9", square: "1:1" };
/** Clips longer than this cost more and are rarely needed for one scene. */
const MAX_CLIP_SECONDS = 10;
/** How long a clip may take. A small GPU of your own can need most of an hour for one, and queues them. */
const giveUpAfterMin = (provider: string | null) => (provider === "freefield" ? 60 : 20);

const pollEvery = () => Number(process.env.CLIP_POLL_MS) || 10000;
const store = globalThis as unknown as { __pmClips?: Map<string, Promise<void>> };
const active = (store.__pmClips ??= new Map());

export const waitForClip = (id: string) => active.get(id);

async function setClip(id: string, fields: Partial<ClipRow>) {
  const db = await getDb();
  const [row] = await db.update(schema.videoClips).set({ ...fields, updatedAt: new Date() }).where(eq(schema.videoClips.id, id)).returning();
  return row;
}

/**
 * A CMO reel or an ad is rendered without waiting forever for slow free models. When a clip arrives afterwards,
 * the video is rendered again by itself, once no other clip for it is on the way. Other videos wait for a person.
 */
async function renderLateClips(projectId: string) {
  const db = await getDb();
  await waitForRender(projectId);
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, projectId));
  if (!project?.outputResourceId || footageRunning(projectId)) return;
  const [post] = await db.select({ status: schema.cmoPosts.status }).from(schema.cmoPosts).where(eq(schema.cmoPosts.videoProjectId, projectId));
  const [ad] = await db.select({ id: schema.ads.id }).from(schema.ads).where(eq(schema.ads.videoProjectId, projectId));
  if (!ad && (!post || post.status === "published")) return;
  const waiting = await db.select({ id: schema.videoClips.id }).from(schema.videoClips).where(and(eq(schema.videoClips.projectId, projectId), eq(schema.videoClips.status, "generating")));
  if (!waiting.length) await startRender(projectId);
}

/** Saves a finished clip to the library, and puts it in its scene unless that scene already has footage. */
async function finish(clip: ClipRow, video: Buffer) {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, clip.projectId));
  const resource = await createFileResource({
    title: `${project?.title ?? "Video"}, scene ${clip.sceneIndex + 1} (AI clip)`,
    description: `AI clip made with ${VIDEO_PRESETS[clip.provider as keyof typeof VIDEO_PRESETS]?.name ?? clip.provider}, model ${clip.model}. Prompt: ${clip.prompt.slice(0, 600)}`,
    category: "content",
    trustLevel: "ai_draft",
    fileName: "ai-clip.mp4",
    data: video,
    campaignId: project?.campaignId ?? null,
    createdBy: "video",
  });
  await setClip(clip.id, { status: "done", resourceId: resource.id, error: null });
  // Clips of one video often finish together. The plan is read again under a lock, so none overwrites another's scene.
  const placed = await db.transaction(async (tx) => {
    const [now] = await tx.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, clip.projectId)).for("update");
    const scene = now?.plan?.scenes[clip.sceneIndex];
    if (!now?.plan || !scene || scene.clipResourceId) return false;
    const scenes = now.plan.scenes.map((s, i) => (i === clip.sceneIndex ? { ...s, clipResourceId: resource.id } : s));
    await tx
      .update(schema.videoProjects)
      .set({ plan: { ...now.plan, scenes }, ...(now.status === "rendered" ? { status: "planned" } : {}), updatedAt: new Date() })
      .where(eq(schema.videoProjects.id, now.id));
    return true;
  });
  if (placed) void inBackground(() => renderLateClips(clip.projectId)).catch(() => {});
  await logActivity({ action: "AI clip generated", detail: `${project?.title ?? "Video"}, scene ${clip.sceneIndex + 1}, ${(video.length / 1048576).toFixed(1)} MB`, actor: "video" });
}

const retryEvery = () => Number(process.env.CLIP_BUSY_RETRY_MS) || 60000;
const BUSY_ATTEMPTS = 20;
/** With a backup ready, waiting long for the main provider only makes the video late. */
const BUSY_ATTEMPTS_WITH_BACKUP = 3;

/** Asks a busy or unreachable provider again every minute: for 3 minutes when a backup is ready, else for 20. */
function retryWhenBusy(clip: ClipRow, cfg: VideoConfig, req: ClipRequest) {
  if (active.has(clip.id)) return;
  const run = held(clip, "The clip could not be started.", async () => {
    const hasBackup = Boolean(await nextSlot(clip));
    const attempts = hasBackup ? BUSY_ATTEMPTS_WITH_BACKUP : BUSY_ATTEMPTS;
    let last = "";
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await new Promise((r) => setTimeout(r, retryEvery()));
      try {
        const job = await videoProvider(cfg.provider!).submit(cfg, req);
        active.delete(clip.id);
        await started(clip, cfg, job);
        return;
      } catch (err) {
        const message = err instanceof VideoProviderError ? err.message : "The AI video provider could not be reached.";
        if (!(err instanceof VideoProviderError && err.busy)) return void (await failAndFallBack(clip, message));
        last = message;
        await setClip(clip.id, { error: `${message} Tried ${attempt + 1} times; trying again every minute.` });
      }
    }
    await failAndFallBack(clip, `${last} It still did not work after ${attempts} minutes.${hasBackup ? "" : " Try again later."}`);
  }).finally(() => {
    if (active.get(clip.id) === run) active.delete(clip.id);
  });
  active.set(clip.id, run);
}

/**
 * Runs clip work in the background, held in its workspace until it ends so the request ending does not let its
 * database close, and records a failure on the clip.
 */
function held(clip: ClipRow, why: string, work: () => Promise<unknown>): Promise<void> {
  return inBackground(() => work().then(() => {}, (err) => fail(clip, err instanceof Error ? err.message : why)));
}

async function fail(clip: ClipRow, message: string) {
  await setClip(clip.id, { status: "failed", error: message.slice(0, 500) });
  await logActivity({ level: "error", action: "AI clip failed", detail: message.slice(0, 300), actor: "video" });
}

/** Which saved provider made a clip: its slot, or none when that provider was changed or removed. */
async function configFor(clip: Pick<ClipRow, "provider" | "model" | "providerSlot">) {
  const slots = await getVideoSlots();
  const ready = slots.filter((x) => !x.cfg.problem && x.cfg.provider === clip.provider);
  if (clip.providerSlot != null) return ready.find((x) => x.slot === clip.providerSlot) ?? null;
  // A job is followed by its id, so the same provider is enough. An exact model match decides between two.
  return ready.find((x) => x.cfg.model === clip.model) ?? ready[0] ?? null;
}

/** The next backup after the one that made this clip, skipping slots that are not set up. */
async function nextSlot(clip: Pick<ClipRow, "provider" | "model" | "providerSlot">) {
  const from = clip.providerSlot ?? (await configFor(clip))?.slot ?? 0;
  return (await getVideoSlots()).find((x) => x.slot > from && !x.cfg.problem && x.cfg.provider) ?? null;
}

/**
 * When a provider fails, blocks a clip or reaches its limit, the same scene moves on to the next backup.
 * That one moves on in turn, so the clip goes down the whole list until one works.
 * Returns the new clip, or null when no backup is left.
 */
async function tryBackup(clip: ClipRow): Promise<ClipRow | null> {
  const next = await nextSlot(clip);
  if (!next) return null;
  try {
    await setClip(clip.id, { error: `${clip.error ?? ""} Trying ${VIDEO_PRESETS[next.cfg.provider!].name} (${videoSlotLabel(next.slot)}) instead.`.trim().slice(0, 500) });
    return await startClip({ projectId: clip.projectId, sceneIndex: clip.sceneIndex, prompt: clip.prompt }, next.slot);
  } catch (err) {
    await logActivity({ level: "warn", action: "Backup video provider could not start", detail: err instanceof Error ? err.message.slice(0, 300) : "", actor: "video" });
    return null;
  }
}

async function failAndFallBack(clip: ClipRow, message: string) {
  await fail(clip, message);
  const [row] = await (await getDb()).select().from(schema.videoClips).where(eq(schema.videoClips.id, clip.id));
  return tryBackup(row ?? { ...clip, error: message });
}

/** Checks a job until it finishes. Network hiccups are retried, because the clip may already be paid for. */
function follow(clip: ClipRow, cfg: VideoConfig) {
  if (active.has(clip.id)) return;
  const job: ClipJob = { externalId: clip.externalId!, pollUrl: clip.pollUrl, resultUrl: clip.resultUrl };
  const run = held(clip, "The clip could not be saved.", async () => {
    const started = clip.createdAt.getTime();
    let hiccups = 0;
    for (;;) {
      if (Date.now() - started > giveUpAfterMin(cfg.provider) * 60000) return void (await failAndFallBack(clip, `The provider took more than ${giveUpAfterMin(cfg.provider)} minutes. Check its dashboard, then try again.`));
      await new Promise((r) => setTimeout(r, pollEvery()));
      try {
        const result = await videoProvider(cfg.provider!).check(cfg, job);
        hiccups = 0;
        if (result.state === "done") return finish(clip, result.video);
        if (result.state === "failed") return void (await failAndFallBack(clip, result.error));
      } catch (err) {
        // A wrong key or unknown job will not fix itself. Other errors get a few more tries.
        const message = err instanceof Error ? err.message : "The provider could not be checked.";
        if (/rejected the (API key|passcode)|does not know/i.test(message) || ++hiccups >= 5) return void (await failAndFallBack(clip, message));
      }
    }
  }).finally(() => active.delete(clip.id));
  active.set(clip.id, run);
}

export async function startClip(input: { projectId: string; sceneIndex: number; prompt?: string; useSceneImage?: boolean; auto?: boolean }, which: VideoSlot = "main"): Promise<ClipRow> {
  await requireFlag("aiVideo");
  const db = await getDb();
  let slot = slotNumber(which);
  let cfg = await getVideoConfig(slot);
  // When the main one is not set up, the first backup that is ready is used directly.
  if (slot === 0 && cfg.problem) {
    const ready = (await getVideoSlots()).find((x) => !x.cfg.problem);
    if (ready) ({ slot, cfg } = ready);
  }
  if (cfg.problem || !cfg.provider) throw new ApiError(400, cfg.problem ?? "No AI video provider is set up.", "VIDEO_NOT_CONFIGURED");
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, input.projectId));
  if (!project) throw new ApiError(404, "Video project not found.", "NOT_FOUND");
  const scene = project.plan?.scenes[input.sceneIndex];
  if (!scene) throw new ApiError(400, "That scene does not exist. Save the storyboard, then try again.", "NO_SCENE");
  const prompt = (input.prompt ?? scene.aiPrompt ?? scene.visual ?? "").trim();
  if (prompt.length < 5) throw new ApiError(400, "Describe what the clip should show.", "VALIDATION");

  const busy = await db.select({ id: schema.videoClips.id }).from(schema.videoClips).where(and(eq(schema.videoClips.projectId, project.id), eq(schema.videoClips.sceneIndex, input.sceneIndex), eq(schema.videoClips.status, "generating")));
  if (busy.length) throw new ApiError(409, "A clip for this scene is already being generated.", "ALREADY_RUNNING");

  // A daily cap protects against surprise bills. Failed clips count, because providers may still charge for them.
  const limits = await getLimits();
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const today = await db.select({ id: schema.videoClips.id }).from(schema.videoClips).where(gte(schema.videoClips.createdAt, since));
  if (today.length >= limits.maxAiClipsPerDay) {
    throw new ApiError(429, `The limit of ${limits.maxAiClipsPerDay} AI clips in 24 hours was reached. Raise it in Settings, under Usage and approval.`, "CLIP_LIMIT");
  }

  let image: ClipRequest["image"] = null;
  if (input.useSceneImage && supportsStartImage(cfg.provider) && scene.imageResourceId) {
    const [res] = await db.select().from(schema.resources).where(eq(schema.resources.id, scene.imageResourceId));
    if (res?.storageKey && res.mimeType?.startsWith("image/")) image = { data: await getStorage().read(res.storageKey), mimeType: res.mimeType };
  }

  const durationSec = Math.max(3, Math.min(MAX_CLIP_SECONDS, Math.round(Number(scene.durationSec) || 5)));
  const aspectRatio = ASPECT[project.format] ?? "9:16";
  const [clip] = await db
    .insert(schema.videoClips)
    .values({ projectId: project.id, sceneIndex: input.sceneIndex, prompt, provider: cfg.provider, model: cfg.model, providerSlot: slot, durationSec, aspectRatio, status: "generating" })
    .returning();
  await logActivity({ action: "AI clip requested", detail: `${project.title}, scene ${input.sceneIndex + 1}, ${VIDEO_PRESETS[cfg.provider].name}${slot ? ` (${videoSlotLabel(slot)})` : ""}`, actor: slot || input.auto ? "video" : "user" });

  const req = { prompt, durationSec, aspectRatio, image };
  let job: ClipJob;
  try {
    job = await videoProvider(cfg.provider).submit(cfg, req);
  } catch (err) {
    const message = err instanceof VideoProviderError ? err.message : "The AI video provider could not be reached.";
    // A busy provider is asked again in the background, instead of giving up.
    if (err instanceof VideoProviderError && err.busy) {
      const waiting = await setClip(clip.id, { error: `${message} Trying again every minute.` });
      retryWhenBusy(waiting, cfg, req);
      return waiting;
    }
    const backup = await failAndFallBack(clip, message);
    if (backup) return backup;
    throw new ApiError(502, message, "VIDEO_PROVIDER_ERROR");
  }
  return started(clip, cfg, job);
}

/** Saves the provider's job and starts following it. */
async function started(clip: ClipRow, cfg: VideoConfig, job: ClipJob) {
  const saved = await setClip(clip.id, { externalId: job.externalId, pollUrl: job.pollUrl ?? null, resultUrl: job.resultUrl ?? null, error: null });
  if (job.video) {
    const video = job.video;
    const done = held(saved, "The clip could not be saved.", () => finish(saved, video)).finally(() => active.delete(saved.id));
    active.set(saved.id, done);
  } else {
    follow(saved, cfg);
  }
  return saved;
}

/** Picks up clips that were still generating when the server stopped. Called whenever clips are listed. */
export async function resumeClips() {
  const db = await getDb();
  const rows = await db.select().from(schema.videoClips).where(eq(schema.videoClips.status, "generating"));
  const waiting = rows.filter((r) => !active.has(r.id));
  if (!waiting.length) return;
  for (const row of waiting) {
    const found = await configFor(row);
    if (!row.externalId && found && /trying again every minute/i.test(row.error ?? "")) {
      retryWhenBusy(row, found.cfg, { prompt: row.prompt, durationSec: row.durationSec, aspectRatio: row.aspectRatio as ClipRequest["aspectRatio"] });
    } else if (!row.externalId) {
      await fail(row, "Stopped before the provider accepted the job. Try again.");
    } else if (!found) {
      await fail(row, "The AI video provider was changed or removed before this clip finished. Check the provider's dashboard for the result.");
    } else {
      follow(row, found.cfg);
    }
  }
}

export async function listClips(projectId: string) {
  await resumeClips();
  const db = await getDb();
  return db.select().from(schema.videoClips).where(eq(schema.videoClips.projectId, projectId)).orderBy(desc(schema.videoClips.createdAt)).limit(100);
}
