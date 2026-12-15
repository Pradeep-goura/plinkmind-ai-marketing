// AI video providers. Each one starts a generation job, then reports on it until a video file is ready.
// To add a provider, write an object with submit() and check(), and add it to PROVIDERS below.
import type { VideoConfig, VideoProviderId } from "@/lib/settings";

export type ClipRequest = {
  prompt: string;
  durationSec: number;
  aspectRatio: "9:16" | "16:9" | "1:1";
  /** Optional starting image, sent only to providers that accept one. */
  image?: { data: Buffer; mimeType: string } | null;
};

/** What a provider returns when a job starts. Saved to the database so polling can resume after a restart. */
export type ClipJob = { externalId: string; pollUrl?: string | null; resultUrl?: string | null; video?: Buffer | null };

export type ClipCheck = { state: "running" } | { state: "done"; video: Buffer } | { state: "failed"; error: string };

type Provider = {
  submit(cfg: VideoConfig, req: ClipRequest): Promise<ClipJob>;
  check(cfg: VideoConfig, job: ClipJob): Promise<ClipCheck>;
};

/** Errors from before the request was sent. Nothing reached the provider, so asking again cannot pay twice. */
const NOT_SENT = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT"];

function notSent(err: unknown) {
  const cause = (err as { cause?: { code?: string; message?: string; errors?: { code?: string }[] } } | null)?.cause;
  const codes = [cause?.code, ...(cause?.errors ?? []).map((e) => e.code)];
  return codes.some((c) => c && NOT_SENT.includes(c)) || /before secure TLS connection/i.test(cause?.message ?? "");
}

export class VideoProviderError extends Error {
  constructor(message: string, public busy = false) {
    super(message);
  }
}

/** Providers in China answer in Chinese. The common replies are put into English. */
function translate(detail: string) {
  if (/访问量过大|稍后再试|繁忙|并发/.test(detail)) return "The model is overloaded right now (too many people are using it).";
  if (/余额不足|欠费/.test(detail)) return "The account has no balance left.";
  if (/实名认证/.test(detail)) return "The account needs real-name verification on the provider's site.";
  if (/敏感|违规|不安全/.test(detail)) return "The provider's content filter refused this prompt.";
  return detail;
}

const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

async function readError(res: Response) {
  const text = (await res.text().catch(() => "")).slice(0, 600);
  try {
    const json = JSON.parse(text) as { error?: { message?: string } | string; detail?: unknown; message?: string; msg?: string };
    const message = typeof json.error === "string" ? json.error : json.error?.message ?? json.message ?? json.msg ?? (typeof json.detail === "string" ? json.detail : json.detail ? JSON.stringify(json.detail) : "");
    return message || text;
  } catch {
    return text;
  }
}

async function failure(res: Response, label: string): Promise<never> {
  const detail = translate((await readError(res)).slice(0, 300));
  if (res.status === 401 || res.status === 403) throw new VideoProviderError(`${label} rejected the API key. Check it in Settings.`);
  if (res.status === 402) throw new VideoProviderError(`${label} says the account has no credit left. ${detail}`.trim());
  if (res.status === 404) throw new VideoProviderError(`${label} does not know this model. Check the model name in Settings. ${detail}`.trim());
  if (res.status === 429 || res.status === 503) throw new VideoProviderError(`${label} is busy or its limit was reached. ${detail}`.trim(), true);
  throw new VideoProviderError(`${label} returned an error (${res.status}). ${detail}`.trim());
}

async function request(url: string, init: RequestInit, label: string, timeoutMs = 120000) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new VideoProviderError(timedOut ? `${label} took too long to respond.` : `Could not reach ${label} at ${new URL(url).host}.`, !timedOut && notSent(err));
  }
}

/** Downloads a finished video. Providers return their own file links, so the size is capped. */
export async function downloadVideo(url: string, headers: Record<string, string>, label: string): Promise<Buffer> {
  const res = await request(url, { headers, redirect: "follow" }, label, 300000);
  if (!res.ok) await failure(res, label);
  const declared = Number(res.headers.get("content-length"));
  if (declared > MAX_VIDEO_BYTES) throw new VideoProviderError(`${label} returned a video larger than ${MAX_VIDEO_BYTES / 1048576} MB.`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_VIDEO_BYTES) throw new VideoProviderError(`${label} returned a video larger than ${MAX_VIDEO_BYTES / 1048576} MB.`);
  return data;
}

/** Finds the first video link in a provider's result, whatever shape the model uses. */
export function findVideoUrl(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === "string") return /^https?:\/\//.test(value) && (/\.(mp4|mov|webm)(\?|$)/i.test(value) || depth === 0) ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findVideoUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    // Named video fields first, then anything else that holds a video link.
    for (const key of ["video", "videos", "output", "url"]) {
      if (key in obj) {
        const v = obj[key];
        if (typeof v === "string" && /^https?:\/\//.test(v)) return v;
        const found = findVideoUrl(v, depth + 1);
        if (found) return found;
      }
    }
    for (const v of Object.values(obj)) {
      const found = findVideoUrl(v, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Google Gemini, through the Interactions API with Gemini Omni Flash.
 * The job runs in the background on Google's side, and the finished video comes back inline or as a file link.
 */
const gemini: Provider = {
  async submit(cfg, req) {
    // Omni Flash takes its length from the prompt, and supports 9:16 and 16:9.
    const aspect = req.aspectRatio === "9:16" ? "9:16" : "16:9";
    const text = `${req.durationSec} second, ${aspect} video. ${req.prompt}`;
    const input = req.image ? [{ type: "image", data: req.image.data.toString("base64"), mime_type: req.image.mimeType }, { type: "text", text: `<FIRST_FRAME> ${text}` }] : text;
    const res = await request(
      `${cfg.baseUrl}/interactions`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": cfg.apiKey ?? "" },
        body: JSON.stringify({ model: cfg.model, input, background: true, store: true, response_format: { type: "video", aspect_ratio: aspect } }),
      },
      "Google Gemini",
    );
    if (!res.ok) await failure(res, "Google Gemini");
    const json = (await res.json()) as GeminiInteraction;
    if (!json.id) throw new VideoProviderError("Google Gemini did not return a job id.");
    // Some requests finish at once. Keep that video rather than asking for it again.
    const video = json.status === "completed" ? await geminiVideo(cfg, json) : null;
    return { externalId: json.id, video };
  },
  async check(cfg, job) {
    const res = await request(`${cfg.baseUrl}/interactions/${encodeURIComponent(job.externalId)}`, { headers: { "x-goog-api-key": cfg.apiKey ?? "" } }, "Google Gemini");
    if (!res.ok) await failure(res, "Google Gemini");
    const json = (await res.json()) as GeminiInteraction;
    if (json.status === "in_progress" || json.status === "queued" || !json.status) return { state: "running" };
    if (json.status === "completed") return { state: "done", video: await geminiVideo(cfg, json) };
    // Show whatever reason Google gave. Its filter often blocks realistic people, even fictional ones.
    const reason = json.error?.message || (json.error ? JSON.stringify(json.error).slice(0, 300) : "");
    return {
      state: "failed",
      error: `Google Gemini stopped the job (${json.status}). ${reason ? `Reason: ${reason}. ` : "Google gave no reason, which usually means its safety filter blocked it. "}Gemini often blocks videos of realistic people, even fictional ones. Add a backup video provider in Settings, or use Upload clip with a video from a free web tool.`,
    };
  },
};

type GeminiContent = { type?: string; data?: string; uri?: string; mime_type?: string };
type GeminiInteraction = {
  id?: string;
  status?: string;
  error?: { message?: string; code?: string | number };
  steps?: { type?: string; content?: GeminiContent[] }[];
  outputs?: GeminiContent[];
  output_video?: GeminiContent;
};

async function geminiVideo(cfg: VideoConfig, json: GeminiInteraction): Promise<Buffer> {
  const contents: GeminiContent[] = [
    ...(json.output_video ? [json.output_video] : []),
    ...(json.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []),
    ...(json.outputs ?? []),
  ];
  const video = contents.find((c) => c.type === "video" || c.mime_type?.startsWith("video/"));
  if (video?.data) return Buffer.from(video.data, "base64");
  if (video?.uri) return downloadVideo(video.uri, { "x-goog-api-key": cfg.apiKey ?? "" }, "Google Gemini");
  throw new VideoProviderError("Google Gemini finished without a video. It may have been blocked by a safety filter. Try a different prompt.");
}

/**
 * Zhipu BigModel (China), whose CogVideoX-Flash model is free.
 * A job is created with /videos/generations, then read from /async-result/{id}.
 */
const zhipu: Provider = {
  async submit(cfg, req) {
    const res = await request(
      `${cfg.baseUrl}/videos/generations`,
      { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` }, body: JSON.stringify({ model: cfg.model, prompt: req.prompt.slice(0, 1500), ...cfg.extraInput }) },
      "Zhipu BigModel",
    );
    if (!res.ok) await failure(res, "Zhipu BigModel");
    const json = (await res.json()) as { id?: string; task_status?: string };
    if (!json.id) throw new VideoProviderError("Zhipu BigModel did not return a job id.");
    return { externalId: json.id };
  },
  async check(cfg, job) {
    const res = await request(`${cfg.baseUrl}/async-result/${encodeURIComponent(job.externalId)}`, { headers: { authorization: `Bearer ${cfg.apiKey}` } }, "Zhipu BigModel");
    if (!res.ok) await failure(res, "Zhipu BigModel");
    const json = (await res.json()) as { task_status?: string; video_result?: { url?: string }[]; error?: { message?: string } };
    if (json.task_status === "SUCCESS") {
      const url = json.video_result?.find((v) => v.url)?.url;
      if (!url) return { state: "failed", error: "Zhipu BigModel finished without a video link." };
      return { state: "done", video: await downloadVideo(url, {}, "Zhipu BigModel") };
    }
    if (json.task_status === "FAIL") return { state: "failed", error: `Zhipu BigModel could not make this clip. ${json.error?.message ?? "It may have been blocked by a content filter. Try a different prompt."}`.trim() };
    return { state: "running" };
  },
};

/** fal.ai's queue, which serves many video models under one API. */
const fal: Provider = {
  async submit(cfg, req) {
    const input: Record<string, unknown> = { prompt: req.prompt, aspect_ratio: req.aspectRatio, ...cfg.extraInput };
    const res = await request(`${cfg.baseUrl}/${cfg.model.replace(/^\/+/, "")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Key ${cfg.apiKey}` }, body: JSON.stringify(input) }, "fal.ai");
    if (!res.ok) await failure(res, "fal.ai");
    const json = (await res.json()) as { request_id?: string; status_url?: string; response_url?: string };
    if (!json.request_id || !json.status_url || !json.response_url) throw new VideoProviderError("fal.ai did not return a job id.");
    return { externalId: json.request_id, pollUrl: json.status_url, resultUrl: json.response_url };
  },
  async check(cfg, job) {
    const auth = { authorization: `Key ${cfg.apiKey}` };
    const res = await request(job.pollUrl!, { headers: auth }, "fal.ai");
    if (!res.ok && res.status !== 202) await failure(res, "fal.ai");
    const status = (await res.json()) as { status?: string; error?: string };
    if (status.status !== "COMPLETED") return { state: "running" };
    // fal marks failed requests as COMPLETED too, so the result decides.
    if (status.error) return { state: "failed", error: `fal.ai could not make this clip. ${status.error}` };
    const result = await request(job.resultUrl!, { headers: auth }, "fal.ai");
    if (!result.ok) return { state: "failed", error: `fal.ai could not make this clip. ${(await readError(result)).slice(0, 300)}` };
    const url = findVideoUrl(await result.json());
    if (!url) return { state: "failed", error: "fal.ai finished without a video link. This model may not produce video." };
    return { state: "done", video: await downloadVideo(url, {}, "fal.ai") };
  },
};

/** Replicate, which also serves many video models under one API. */
const replicate: Provider = {
  async submit(cfg, req) {
    const input: Record<string, unknown> = { prompt: req.prompt, aspect_ratio: req.aspectRatio, ...cfg.extraInput };
    const [name, version] = cfg.model.split(":");
    const url = version ? `${cfg.baseUrl}/predictions` : `${cfg.baseUrl}/models/${name}/predictions`;
    const body = version ? { version, input } : { input };
    const res = await request(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` }, body: JSON.stringify(body) }, "Replicate");
    if (!res.ok) await failure(res, "Replicate");
    const json = (await res.json()) as { id?: string; urls?: { get?: string } };
    if (!json.id) throw new VideoProviderError("Replicate did not return a job id.");
    return { externalId: json.id, pollUrl: json.urls?.get ?? `${cfg.baseUrl}/predictions/${json.id}` };
  },
  async check(cfg, job) {
    const res = await request(job.pollUrl!, { headers: { authorization: `Bearer ${cfg.apiKey}` } }, "Replicate");
    if (!res.ok) await failure(res, "Replicate");
    const json = (await res.json()) as { status?: string; output?: unknown; error?: unknown };
    if (json.status === "succeeded") {
      const url = findVideoUrl(json.output);
      if (!url) return { state: "failed", error: "Replicate finished without a video link. This model may not produce video." };
      return { state: "done", video: await downloadVideo(url, {}, "Replicate") };
    }
    if (json.status === "failed" || json.status === "canceled") return { state: "failed", error: `Replicate could not make this clip. ${json.error ? String(json.error).slice(0, 300) : json.status}` };
    return { state: "running" };
  },
};

/**
 * Agnes AI (Singapore), through its OpenAI Videos-style API. Agnes Video 2.5 Flash is free for a limited time.
 * A job is created with POST /v1/videos, then read from /agnesapi?video_id=...&model_name=...
 * Some accounts get a video_id that the result endpoint does not know, so the older /v1/videos/{task_id} is the fallback.
 */
const AGNES_ASPECTS = new Set(["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);
const agnes: Provider = {
  async submit(cfg, req) {
    const seconds = String(Math.min(12, Math.max(4, Math.round(req.durationSec))));
    const body = { model: cfg.model, prompt: req.prompt.slice(0, 2000), mode: "text", seconds, size: "720P", aspect_ratio: AGNES_ASPECTS.has(req.aspectRatio) ? req.aspectRatio : "9:16", ...cfg.extraInput };
    const res = await request(`${cfg.baseUrl}/videos`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` }, body: JSON.stringify(body) }, "Agnes AI");
    if (!res.ok) await failure(res, "Agnes AI");
    const json = (await res.json()) as { id?: string; video_id?: string; task_id?: string; data?: { id?: string; video_id?: string; task_id?: string } };
    const task = json.task_id ?? json.id ?? json.data?.task_id ?? json.data?.id;
    const videoId = json.video_id ?? json.data?.video_id ?? task;
    if (!videoId || !task) throw new VideoProviderError("Agnes AI did not return a job id.");
    const root = cfg.baseUrl.replace(/\/v1$/, "");
    return {
      externalId: videoId,
      pollUrl: `${root}/agnesapi?video_id=${encodeURIComponent(videoId)}&model_name=${encodeURIComponent(cfg.model)}`,
      resultUrl: `${cfg.baseUrl}/videos/${encodeURIComponent(task)}`,
    };
  },
  async check(cfg, job) {
    const auth = { authorization: `Bearer ${cfg.apiKey}` };
    let res = await request(job.pollUrl!, { headers: auth }, "Agnes AI");
    // The recommended lookup sometimes does not know the id yet. The task lookup still works.
    if ((res.status === 404 || res.status === 400) && job.resultUrl) res = await request(job.resultUrl, { headers: auth }, "Agnes AI");
    if (!res.ok) await failure(res, "Agnes AI");
    const raw = (await res.json()) as Record<string, unknown> & { data?: Record<string, unknown> };
    const json = (raw.data && typeof raw.data === "object" && "status" in raw.data ? raw.data : raw) as { status?: string; url?: string; video_url?: string; error?: unknown };
    const status = String(json.status ?? "").toLowerCase();
    if (status === "completed" || status === "succeeded" || status === "success") {
      const url = json.url || json.video_url || findVideoUrl(json);
      if (!url) return { state: "failed", error: "Agnes AI finished without a video link." };
      return { state: "done", video: await downloadVideo(url, {}, "Agnes AI") };
    }
    if (status === "failed" || status === "error" || status === "cancelled") {
      const reason = typeof json.error === "string" ? json.error : (json.error as { message?: string } | null)?.message ?? "";
      return { state: "failed", error: `Agnes AI could not make this clip. ${reason || "It may have been blocked by a content filter. Try a different prompt."}`.trim() };
    }
    return { state: "running" };
  },
};

const PROVIDERS: Record<VideoProviderId, Provider> = { gemini, zhipu, fal, replicate, agnes };

export function videoProvider(id: VideoProviderId): Provider {
  return PROVIDERS[id];
}

/** Whether a provider can start from an image. Marketplace models name that input differently, so only Gemini does here. */
export const supportsStartImage = (id: VideoProviderId | null) => id === "gemini";
