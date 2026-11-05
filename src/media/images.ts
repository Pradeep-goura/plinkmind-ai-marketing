// AI image providers. To add one, write a function returning image bytes and add it to the switch below.
import { ApiError } from "@/lib/api";
import { getImageConfig } from "@/lib/settings";

type GeneratedImage = { data: Buffer; extension: string };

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
  if (!res.ok) throw new ApiError(502, `The image provider returned an error (${res.status}): ${(await res.text()).slice(0, 200)}`, "IMAGE_PROVIDER_ERROR");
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
  if (!res.ok) throw new ApiError(502, `Hugging Face returned an error (${res.status}): ${(await res.text()).slice(0, 200)}`, "IMAGE_PROVIDER_ERROR");
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) throw new ApiError(502, "Hugging Face responded without an image.", "IMAGE_PROVIDER_ERROR");
  return { data: Buffer.from(await res.arrayBuffer()), extension: type.includes("jpeg") ? "jpg" : "png" };
}

export async function generateAiImage(prompt: string, width: number, height: number): Promise<GeneratedImage> {
  const cfg = await getImageConfig();
  if (cfg.problem) throw new ApiError(400, cfg.problem, "IMAGE_NOT_CONFIGURED");
  return cfg.provider === "huggingface" ? huggingFace(cfg, prompt) : openAiCompatible(cfg, prompt, width, height);
}
