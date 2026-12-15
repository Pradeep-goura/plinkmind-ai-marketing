// Finds one picture for a design or a video scene: the AI image provider, then a free stock photo, then free AI Horde.
// It never fails. With nothing found, the brand design is used instead.
import { getImageConfig, getSetting } from "@/lib/settings";
import { aiHorde, generateAiImage } from "./images";
import { stockPhoto } from "./stock";
import { IMAGE_PROMPT_SUFFIX } from "./visual-prompts";

export async function findPicture(opts: { prompt: string; width: number; height: number; stockQuery?: string; index?: number }): Promise<{ data: Buffer | null; source: string }> {
  const { prompt, width, height } = opts;
  const full = `${prompt}. ${IMAGE_PROMPT_SUFFIX}`;
  const cfg = await getImageConfig();
  if (!cfg.problem && cfg.provider !== "aihorde") {
    try {
      return { data: (await generateAiImage(full, width, height)).data, source: "the AI image provider" };
    } catch {
      /* falls through to a stock photo */
    }
  }
  try {
    const photo = await stockPhoto(opts.stockQuery || prompt, height > width ? "vertical" : width > height ? "horizontal" : "square", opts.index ?? 0);
    if (photo) return { data: photo.data, source: photo.credit };
  } catch {
    /* falls through to free AI Horde */
  }
  if (cfg.provider === "aihorde") {
    try {
      return { data: (await generateAiImage(full, width, height)).data, source: "AI Horde" };
    } catch {
      /* the brand design is used */
    }
  } else if ((await getSetting<{ freeImages?: boolean }>("cmo", {})).freeImages !== false) {
    try {
      const base = process.env.AI_HORDE_URL || "https://aihorde.net/api/v2";
      return { data: (await aiHorde({ baseUrl: base, apiKey: null, model: "" }, full, width, height)).data, source: "AI Horde" };
    } catch {
      /* the brand design is used */
    }
  }
  return { data: null, source: "the brand design" };
}
