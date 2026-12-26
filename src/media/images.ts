// AI image providers. To add one, write a function returning image bytes and add it to the switch below.
import { ApiError } from "@/lib/api";
import sharp from "sharp";
import { getImageConfig } from "@/lib/settings";
import { freefieldImage } from "./freefield";

type GeneratedImage = { data: Buffer; extension: string };

/** The provider's refusal in plain words. An empty account is the common one, and only the owner can fix it. */
export function refusal(name: string, status: number, body: string) {
  const empty = status === 402 || /no credits|insufficient.{0,10}(quota|credit|balance|funds)|billing.{0,10}limit|exceeded your.{0,30}(quota|credits)/i.test(body);
  const text = empty ? `${name} has no credits left. Add credits to that account, or choose another image provider in Settings.` : `${name} returned an error (${status}): ${body.slice(0, 200)}`;
  return new ApiError(502, text, "IMAGE_PROVIDER_ERROR");
}

function closestOpenAiSize(width: number, height: number) {
  if (Math.abs(width - height) < 80) return "1024x1024";
  return width > height ? "1536x1024" : "1024x1536";
}

async function openAiCompatible(cfg: { baseUrl: string; apiKey: string | null; model: string }, prompt: string, width: number, height: number): Promise<GeneratedImage> {
  const res = await fetch(`${cfg.baseUrl}/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model: cfg.model, prompt, n: 1, size: closestOpenAiSize(width, height) }),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw refusal("The image provider", res.status, await res.text());
  const json = (await res.json()) as { data?: { b64_json?: string; url?: string }[] };
  const item = json.data?.[0];
  if (item?.b64_json) return { data: Buffer.from(item.b64_json, "base64"), extension: "png" };
  if (item?.url) {
    const image = await fetch(item.url, { signal: AbortSignal.timeout(60000) });
    if (image.ok) return { data: Buffer.from(await image.arrayBuffer()), extension: "png" };
  }
  throw new ApiError(502, "The image provider responded without an image.", "IMAGE_PROVIDER_ERROR");
}

async function huggingFace(cfg: { apiKey: string | null; model: string }, prompt: string): Promise<GeneratedImage> {
  const res = await fetch(`https://router.huggingface.co/hf-inference/models/${cfg.model}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ inputs: prompt }),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw refusal("Hugging Face", res.status, await res.text());
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) throw new ApiError(502, "Hugging Face responded without an image.", "IMAGE_PROVIDER_ERROR");
  return { data: Buffer.from(await res.arrayBuffer()), extension: type.includes("jpeg") ? "jpg" : "png" };
}

export async function generateAiImage(prompt: string, width: number, height: number): Promise<GeneratedImage> {
  const cfg = await getImageConfig();
  if (cfg.problem) throw new ApiError(400, cfg.problem, "IMAGE_NOT_CONFIGURED");
  if (cfg.provider === "aihorde") return aiHorde(cfg, prompt, width, height);
  if (cfg.provider === "freefield") {
    try {
      const png = await sharp(await freefieldImage(cfg, prompt, width, height)).resize(width, height, { fit: "cover" }).png().toBuffer();
      return { data: png, extension: "png" };
    } catch (err) {
      throw new ApiError(502, err instanceof Error ? err.message : "Freefield could not make this picture.", "IMAGE_PROVIDER_ERROR");
    }
  }
  return cfg.provider === "huggingface" ? huggingFace(cfg, prompt) : openAiCompatible(cfg, prompt, width, height);
}

/**
 * AI Horde: a free, volunteer-run GPU network. A job is queued, checked until done, then downloaded.
 * Without an account it waits behind registered users, so a picture can take a few minutes.
 */
export async function aiHorde(cfg: { baseUrl: string; apiKey: string | null; model: string }, prompt: string, width: number, height: number): Promise<GeneratedImage> {
  const headers = { "content-type": "application/json", apikey: cfg.apiKey ?? "0000000000", "Client-Agent": "plinkmind-ai-marketing:1.0:github" };
  // Anonymous jobs must stay small. The shape is kept, and the picture is enlarged afterwards.
  const scale = Math.min(1, Math.sqrt((512 * 768) / (width * height)));
  const w = Math.max(64, Math.floor((width * scale) / 64) * 64);
  const h = Math.max(64, Math.floor((height * scale) / 64) * 64);
  const fail = (message: string): never => {
    throw new ApiError(502, `AI Horde: ${message}`, "IMAGE_PROVIDER_ERROR");
  };
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/generate/async`, {
      method: "POST",
      headers,
      body: JSON.stringify({ prompt: prompt.slice(0, 1000), params: { width: w, height: h, steps: 20, n: 1, sampler_name: "k_euler_a", cfg_scale: 7 }, nsfw: false, censor_nsfw: true, r2: true, ...(cfg.model ? { models: [cfg.model] } : {}) }),
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    return fail("could not be reached.");
  }
  if (res.status === 401) fail("the API key was not accepted. Leave it empty to use AI Horde anonymously.");
  if (res.status === 429) fail("too many requests. Wait a minute, then try again.");
  if (!res.ok) fail(`returned an error (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const { id } = (await res.json()) as { id?: string };
  if (!id) fail("did not return a job id.");
  const pollMs = Number(process.env.HORDE_POLL_MS) || 5000;
  const until = Date.now() + 15 * 60000;
  for (;;) {
    await new Promise((r) => setTimeout(r, pollMs));
    const check = await fetch(`${cfg.baseUrl}/generate/check/${id}`, { headers, signal: AbortSignal.timeout(30000) }).then((r) => r.json()).catch(() => null) as { done?: boolean; faulted?: boolean; is_possible?: boolean } | null;
    if (check?.faulted) fail("the job failed on the volunteer's computer. Try again.");
    if (check?.is_possible === false) fail("no volunteer can run this job right now. Try a smaller picture or another model.");
    if (check?.done) break;
    if (Date.now() > until) fail("the queue took more than 15 minutes. Try again later.");
  }
  const status = (await fetch(`${cfg.baseUrl}/generate/status/${id}`, { headers, signal: AbortSignal.timeout(30000) }).then((r) => r.json())) as { generations?: { img?: string; censored?: boolean }[] };
  const gen = status.generations?.[0];
  if (!gen?.img) fail("finished without a picture.");
  if (gen!.censored) fail("the picture was filtered by its safety check. Try a different prompt.");
  let data: Buffer;
  if (/^https?:\/\//.test(gen!.img!)) {
    const file = await fetch(gen!.img!, { signal: AbortSignal.timeout(60000) });
    if (!file.ok) fail(`the picture could not be downloaded (${file.status}).`);
    data = Buffer.from(await file.arrayBuffer());
  } else {
    data = Buffer.from(gen!.img!, "base64");
  }
  const png = await sharp(data).resize(width, height, { fit: "cover" }).png().toBuffer();
  return { data: png, extension: "png" };
}
