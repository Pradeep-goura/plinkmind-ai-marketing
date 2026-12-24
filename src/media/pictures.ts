// Finds one picture for a design or a video scene: the AI image provider, a stock photo (Pexels or Pixabay),
// a free public-domain photo from Openverse, then free AI Horde. Every post gets a real picture; a plain
// colour design is never used in place of one.
import sharp from "sharp";
import { getImageConfig, getSetting } from "@/lib/settings";
import { aiHorde, generateAiImage } from "./images";
import { openversePhoto } from "./openverse";
import { stockPhoto } from "./stock";
import { imagePromptSuffix } from "./visual-prompts";

export type FoundPicture = { data: Buffer | null; source: string; problems: string[] };
const why = (err: unknown) => (err instanceof Error ? err.message : "unknown error").slice(0, 200);

/** Every picture is saved as PNG, whatever the source sent, and anything that is not a picture is turned away. */
async function asPng(found: FoundPicture): Promise<FoundPicture> {
  if (!found.data) return found;
  try {
    return { ...found, data: await sharp(found.data).rotate().png().toBuffer() };
  } catch {
    return { data: null, source: "", problems: [...found.problems, `${found.source} sent something that is not a picture.`] };
  }
}

export async function findPicture(opts: Parameters<typeof findAny>[0]): Promise<FoundPicture> {
  return asPng(await findAny(opts));
}

async function findAny(opts: { prompt: string; width: number; height: number; stockQuery?: string; index?: number; xr?: boolean; ai?: boolean; /** The brand's own picture style, from its style guide. */ look?: string }): Promise<FoundPicture> {
  const { prompt, width, height } = opts;
  // Plinkmind's own pictures get its XR look; other companies keep plain commercial photography.
  const full = `${prompt}. ${opts.look ? `${opts.look} ` : ""}${imagePromptSuffix(Boolean(opts.xr), Boolean(opts.look))}`;
  const format = height > width ? "vertical" : width > height ? "horizontal" : "square";
  const problems: string[] = [];
  const cfg = await getImageConfig();
  // "ai: false" skips the paid image provider, for example when the owner turned AI photos off for ads.
  if (opts.ai !== false && !cfg.problem && cfg.provider !== "aihorde") {
    try {
      return { data: (await generateAiImage(full, width, height)).data, source: "the AI image provider", problems };
    } catch (err) {
      problems.push(`The AI image provider failed: ${why(err)}`);
    }
  }
  try {
    const photo = await stockPhoto(opts.stockQuery || prompt, format, opts.index ?? 0);
    if (photo) return { data: photo.data, source: photo.credit, problems };
  } catch (err) {
    problems.push(why(err));
  }
  try {
    const photo = await openversePhoto(opts.stockQuery || prompt, format, opts.index ?? 0);
    if (photo) return { data: photo.data, source: photo.credit, problems };
    problems.push("Openverse had no public-domain photo for this.");
  } catch (err) {
    problems.push(why(err));
  }
  if (cfg.provider === "aihorde" || (await getSetting<{ freeImages?: boolean }>("cmo", {})).freeImages !== false) {
    try {
      const horde = cfg.provider === "aihorde" ? cfg : { baseUrl: process.env.AI_HORDE_URL || "https://aihorde.net/api/v2", apiKey: null, model: "" };
      return { data: (await aiHorde(horde, full, width, height)).data, source: "AI Horde", problems };
    } catch (err) {
      problems.push(`AI Horde failed: ${why(err)}`);
    }
  }
  return { data: null, source: "", problems };
}

/**
 * A picture that must exist. It tries every source again a few times, with a different photo each time,
 * and fails with the reasons rather than falling back to a plain colour design.
 */
export async function requirePicture(opts: Parameters<typeof findPicture>[0], tries = 3, waitMs = Number(process.env.PICTURE_RETRY_MS ?? 60000)) {
  let last: FoundPicture | null = null;
  for (let i = 0; i < tries; i++) {
    last = await findPicture({ ...opts, index: (opts.index ?? 0) + i * 7 });
    if (last.data) return { data: last.data, source: last.source, problems: last.problems };
    if (i < tries - 1) await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new Error(`No picture could be found, so nothing was made with a plain background. ${[...new Set(last?.problems ?? [])].join(" ")} Fix that (for example a new key for the image provider in Settings), then press Retry.`);
}
