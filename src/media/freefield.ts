// Freefield (github.com/neuregex/freefield): an open-source studio that runs open image and video models on the
// owner's own or rented GPU. One address and one passcode serve both our pictures and our clips.
// A run is started with a form post, then read from its history until its files are ready.
import { createHash, createHmac } from "node:crypto";
import { getAuthSecret } from "@/lib/crypto";
import type { ClipCheck, ClipJob, ClipRequest } from "./ai-video";
import { request, VideoProviderError } from "./provider-http";

export type FreefieldConfig = { baseUrl: string; apiKey: string | null; model: string; extraInput?: Record<string, unknown> };

type Input = { id: string; type: string; required?: boolean; default?: unknown; min?: number; max?: number; options?: ({ value: unknown } | string | number)[] };
type Need = { kind: string; pack?: string; repos?: string[] } | null;
type App = { id: string; name: string; runnable: boolean; needs: Need; inputs: Input[]; outputs: { type: string }[]; lite: { needs: Need } | null };
type Run = { id: string; status: string; outputs?: { file: string; type: string }[]; error?: { message?: string } | null };

const LABEL = "Freefield";
const MAX_BYTES = 250 * 1024 * 1024;
const FILE_TYPES = new Set(["image", "video", "audio", "images", "file"]);

/** The studio's own address, without a path or the "?key=" of a shared link. */
function origin(cfg: FreefieldConfig) {
  let url: URL;
  try {
    url = new URL(cfg.baseUrl);
  } catch {
    throw new VideoProviderError("The Freefield address in Settings is not a full address. It should start with https://.");
  }
  if (cfg.apiKey && url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new VideoProviderError("Use Freefield's https:// address. Over plain http, anyone on the way could read the passcode.");
  }
  return url.origin;
}

/**
 * Freefield shows each visitor only their own runs, by an id in a cookie. Ours is worked out from the passcode and this
 * server's secret, so a clip can still be found after a restart, and nobody else can guess it.
 */
const visitorId = (passcode: string) => createHmac("sha256", getAuthSecret() ?? "local").update(`freefield:${passcode}`).digest("hex").slice(0, 32);

/** Signed-in cookies, so the passcode is sent once and not with every request. */
const doors = new Map<string, string>();

const NEW_ADDRESS = "A trycloudflare.com address changes each time its tunnel restarts. Start Freefield, then copy the new address into Settings.";

/** Like `request`, and says what to do when a temporary tunnel address no longer exists. */
async function reach(url: string, init: RequestInit, timeoutMs?: number) {
  try {
    return await request(url, init, LABEL, timeoutMs);
  } catch (err) {
    if (err instanceof VideoProviderError && err.busy && new URL(url).hostname.endsWith(".trycloudflare.com")) {
      throw new VideoProviderError(`${err.message} ${NEW_ADDRESS}`, true);
    }
    throw err;
  }
}

async function signIn(cfg: FreefieldConfig, base: string) {
  if (!cfg.apiKey) return "";
  const id = createHash("sha256").update(`${base}\n${cfg.apiKey}`).digest("hex");
  const known = doors.get(id);
  if (known) return known;
  const res = await reach(`${base}/api/gpu?key=${encodeURIComponent(cfg.apiKey)}`, { redirect: "manual" }, 30000);
  await res.body?.cancel();
  const door = res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("ff_key="));
  // A studio with no passcode set answers normally and gives no cookie.
  if (!door && !res.ok) await refuse(res);
  const cookie = [door, `ff_vid=${visitorId(cfg.apiKey)}`].filter(Boolean).join("; ");
  if (doors.size > 100) doors.clear();
  doors.set(id, cookie);
  return cookie;
}

async function refuse(res: Response): Promise<never> {
  const detail = await res.json().then((j: { error?: unknown }) => (typeof j?.error === "string" ? j.error.slice(0, 300) : ""), () => "");
  if (res.status === 401) throw new VideoProviderError("Freefield rejected the passcode. Check it in Settings.");
  // Cloudflare answers for a tunnel whose program was closed.
  if ([502, 504].includes(res.status) || res.status >= 520) {
    throw new VideoProviderError(`Freefield is not running at the saved address. ${NEW_ADDRESS}`);
  }
  // The day's allowance does not come back by waiting a few minutes. A full queue does.
  if (res.status === 429) throw new VideoProviderError(`Freefield's limit was reached. ${detail}`.trim(), !/today|per day|a day/i.test(detail));
  if (res.status === 503) throw new VideoProviderError(`Freefield is busy. ${detail}`.trim(), true);
  throw new VideoProviderError(`Freefield returned an error (${res.status}). ${detail}`.trim());
}

async function call(cfg: FreefieldConfig, path: string, init: RequestInit = {}, timeoutMs?: number): Promise<Response> {
  const base = origin(cfg);
  for (let attempt = 0; ; attempt++) {
    const cookie = await signIn(cfg, base);
    const res = await reach(`${base}${path}`, { ...init, redirect: "manual", headers: cookie ? { cookie } : {} }, timeoutMs);
    if (res.ok) return res;
    // The passcode may have changed since the cookie was made: sign in once more. The refused request did nothing.
    if (res.status === 401 && cookie && attempt === 0) {
      await res.body?.cancel();
      doors.clear();
      continue;
    }
    await refuse(res);
  }
}

const optionValues = (input: Input) => (input.options ?? []).map((o) => String(typeof o === "object" ? o.value : o));

/** "9:16 (Portrait Widescreen)" as a number, or null when an option is not a shape. */
function shape(option: string) {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)/.exec(option);
  return m ? Number(m[1]) / Number(m[2]) : null;
}

const apart = (a: number, b: number) => Math.abs(Math.log(a / b));

type Wanted = { prompt: string; ratio: number; durationSec?: number; image?: ClipRequest["image"] };

/** Fills an app's own inputs. Every app names its choices differently, so they are read from its catalogue entry. */
export function fillInputs(app: Pick<App, "id" | "inputs">, wanted: Wanted, extra: Record<string, unknown> = {}): FormData {
  const form = new FormData();
  const by = new Map(app.inputs.map((i) => [i.id, i]));
  if (!by.has("prompt")) throw new VideoProviderError(`Freefield's "${app.id}" does not work from a written prompt. Choose another app in Settings.`);
  form.set("prompt", wanted.prompt.slice(0, 2000));

  const shapes = optionValues(by.get("aspect") ?? { id: "", type: "" }).filter((o) => shape(o));
  if (shapes.length) form.set("aspect", shapes.sort((a, b) => apart(shape(a)!, wanted.ratio) - apart(shape(b)!, wanted.ratio))[0]);

  const [w, h] = ["width", "height"].map((id) => optionValues(by.get(id) ?? { id: "", type: "" }).map(Number).filter((n) => n > 0));
  if (w.length && h.length) {
    const sizes = w.flatMap((width) => h.map((height) => ({ width, height })));
    // The closest shape first, then the size nearest one megapixel, which these models are made for.
    const score = (s: { width: number; height: number }) => apart(s.width / s.height, wanted.ratio) * 10 + apart(s.width * s.height, 1024 * 1024);
    const best = sizes.sort((a, b) => score(a) - score(b))[0];
    form.set("width", String(best.width));
    form.set("height", String(best.height));
  }

  const duration = by.get("duration");
  if (duration && wanted.durationSec) form.set("duration", String(Math.min(duration.max ?? 10, Math.max(duration.min ?? 2, wanted.durationSec))));

  let image = wanted.image;
  for (const input of app.inputs.filter((i) => FILE_TYPES.has(i.type))) {
    if (input.type === "image" && image) {
      form.set(input.id, new Blob([new Uint8Array(image.data)], { type: image.mimeType }), `start.${image.mimeType.split("/")[1] ?? "png"}`);
      image = null;
    } else if (input.default === undefined) {
      throw new VideoProviderError(`Freefield's "${app.id}" needs ${input.type.startsWith("vid") ? "a" : "an"} ${input.type} file, so it cannot be used here. Choose an app that works from text, such as video-t2v or z-image.`);
    }
  }
  for (const [key, value] of Object.entries(extra)) {
    const input = by.get(key);
    if (input && !FILE_TYPES.has(input.type) && ["string", "number", "boolean"].includes(typeof value)) form.set(key, String(value));
  }
  return form;
}

function whyNot(app: App, need: NonNullable<Need>) {
  const what = `Freefield cannot run "${app.id}" yet:`;
  if (need.kind === "downloading") return `${what} its models are still downloading.`;
  if (need.kind === "token" || need.kind === "license") return `${what} accept the licence of ${need.repos?.join(", ") ?? "its model"} on Hugging Face, then add a read token in the studio's Models panel.`;
  return `${what} download the ${need.pack ?? "app's"} pack in the studio's Models panel.`;
}

/** Finds an app and the version of it this GPU has. "name:lite" asks for the smaller version. */
async function findApp(cfg: FreefieldConfig, model: string, kind: "image" | "video") {
  const [id, version] = model.split(":");
  const { apps = [], lite_here } = (await (await call(cfg, "/api/apps", {}, 60000)).json()) as { apps?: App[]; lite_here?: boolean };
  const app = apps.find((a) => a.id === id);
  if (!app || !app.runnable) throw new VideoProviderError(`Freefield does not know a ready app called "${id}". Check the app name in Settings.`);
  if (!app.outputs.some((o) => o.type === kind)) throw new VideoProviderError(`Freefield's "${id}" does not make ${kind === "image" ? "pictures" : "videos"}. Choose another app in Settings.`);
  const liteReady = Boolean(lite_here && app.lite && !app.lite.needs);
  if (version === "lite" && !liteReady) throw new VideoProviderError(app.lite?.needs ? whyNot(app, app.lite.needs) : `Freefield has no lite version of "${id}" on this GPU.`);
  // A studio set up for a small card may hold only the lite models.
  const lite = version === "lite" || (Boolean(app.needs) && liteReady);
  if (app.needs && !lite) throw new VideoProviderError(whyNot(app, app.needs));
  return { app, lite };
}

async function start(cfg: FreefieldConfig, model: string, kind: "image" | "video", wanted: Wanted): Promise<string> {
  const { app, lite } = await findApp(cfg, model, kind);
  const body = fillInputs(app, wanted, cfg.extraInput);
  const run = (await (await call(cfg, `/api/apps/${encodeURIComponent(app.id)}/run${lite ? "?variant=lite" : ""}`, { method: "POST", body })).json()) as Run;
  if (!run.id) throw new VideoProviderError("Freefield did not return a run id.");
  return run.id;
}

type Result = { state: "running" } | { state: "done"; data: Buffer } | { state: "failed"; error: string };

async function look(cfg: FreefieldConfig, id: string, kind: "image" | "video"): Promise<Result> {
  const path = `/api/history/${encodeURIComponent(id)}`;
  const run = (await (await call(cfg, path)).json()) as Run;
  if (["starting", "queued", "running"].includes(run.status)) return { state: "running" };
  if (run.status !== "succeeded") return { state: "failed", error: `Freefield could not finish this run (${run.status}). ${run.error?.message?.slice(0, 300) ?? ""}`.trim() };
  const file = run.outputs?.find((o) => o.type === kind)?.file;
  if (!file) return { state: "failed", error: `Freefield finished without a ${kind === "image" ? "picture" : "video"}.` };
  const res = await call(cfg, `${path}/files/${encodeURIComponent(file)}`, {}, 300000);
  const tooBig = () => new VideoProviderError("Freefield returned a file larger than 250 MB.");
  if (Number(res.headers.get("content-length")) > MAX_BYTES) throw tooBig();
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_BYTES) throw tooBig();
  return { state: "done", data };
}

const RATIO = { "9:16": 9 / 16, "16:9": 16 / 9, "1:1": 1 };

export const freefieldVideo = {
  async submit(cfg: FreefieldConfig, req: ClipRequest): Promise<ClipJob> {
    // A clip that starts from a picture uses the image-to-video app of the same model family.
    const [id, version] = cfg.model.split(":");
    const twin = ({ "video-t2v": "video", "h3-video": "h3-photo" } as Record<string, string>)[id];
    const model = req.image && twin ? [twin, version].filter(Boolean).join(":") : cfg.model;
    return { externalId: await start(cfg, model, "video", { prompt: req.prompt, ratio: RATIO[req.aspectRatio], durationSec: req.durationSec, image: req.image }) };
  },
  async check(cfg: FreefieldConfig, job: ClipJob): Promise<ClipCheck> {
    const r = await look(cfg, job.externalId, "video");
    return r.state === "done" ? { state: "done", video: r.data } : r;
  },
};

/** Makes one picture and waits for it. The first one after a pause is slow, because the GPU loads the model. */
export async function freefieldImage(cfg: FreefieldConfig, prompt: string, width: number, height: number): Promise<Buffer> {
  const id = await start(cfg, cfg.model, "image", { prompt, ratio: width / height });
  const until = Date.now() + 15 * 60000;
  let hiccups = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, Number(process.env.FREEFIELD_POLL_MS) || 3000));
    try {
      const r = await look(cfg, id, "image");
      hiccups = 0;
      if (r.state === "done") return r.data;
      if (r.state === "failed") throw Object.assign(new VideoProviderError(r.error), { final: true });
    } catch (err) {
      if ((err as { final?: boolean }).final || ++hiccups >= 4) throw err;
    }
    if (Date.now() > until) {
      await call(cfg, `/api/history/${encodeURIComponent(id)}/cancel`, { method: "POST" }, 15000).catch(() => {});
      throw new VideoProviderError("Freefield took more than 15 minutes for this picture.");
    }
  }
}

/** Signs in and checks that the chosen app is ready. It starts nothing, so it uses no GPU time. */
export async function testFreefield(cfg: FreefieldConfig, kind: "image" | "video"): Promise<string> {
  const { app, lite } = await findApp(cfg, cfg.model, kind);
  fillInputs(app, { prompt: "test", ratio: 1 }, cfg.extraInput);
  return `${app.name}${lite ? " (lite)" : ""} is ready for ${kind === "image" ? "pictures" : "videos"}.`;
}
