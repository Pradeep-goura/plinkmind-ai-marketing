// Free stock video for storyboard scenes, from Pixabay or Pexels. Real footage, so there is no queue and no AI filter.
// Each saved clip credits its creator and links back to the site it came from.
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { getPexelsKey, getPixabayKey } from "@/lib/settings";
import { createFileResource } from "@/services/resources";

export type StockSource = "pexels" | "pixabay";
export type StockResult = { source: StockSource; id: number; pageUrl: string; thumbnail: string; duration: number; author: string; width: number; height: number };
/** One downloadable file of a stock video. */
export type StockFile = { width: number; height: number; link: string };
type StockVideo = StockResult & { files: StockFile[] };

const TARGET: Record<string, { w: number; h: number }> = { vertical: { w: 1080, h: 1920 }, horizontal: { w: 1920, h: 1080 }, square: { w: 1080, h: 1080 } };
const MAX_BYTES = 200 * 1024 * 1024;
const NAME: Record<StockSource, string> = { pexels: "Pexels", pixabay: "Pixabay" };

const STOP = new Set("a an the and or of to in on at for with by from as is are be being into onto over under while that this these those it its their his her our your who which what when where how very just only also than then there here some any each other more most up down out off camera shot close medium wide steady handheld slow fast smooth cinematic photorealistic realistic vertical horizontal smartphone video clip scene fictional presenter speaking directly looking".split(" "));

/** Turns a long scene description into a short search, because stock search works best with a few words. */
export function stockKeywords(text: string, max = 5) {
  const words = text.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
  return [...new Set(words)].slice(0, max).join(" ");
}

/** Pixabay asks for answers to be kept for 24 hours, which also saves requests on Pexels. */
const store = globalThis as unknown as { __pmStockCache?: Map<string, { at: number; value: unknown }> };
const cache = (store.__pmStockCache ??= new Map());
const DAY = 24 * 3600 * 1000;

async function getJson<T>(source: StockSource, url: string, headers: Record<string, string>, cacheKey: string): Promise<T> {
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < DAY) return hit.value as T;
  const name = NAME[source];
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  } catch {
    throw new ApiError(502, `Could not reach ${name}.`, "STOCK_ERROR");
  }
  if (res.status === 401 || res.status === 403) throw new ApiError(400, `${name} rejected the API key. Check it in Settings.`, "STOCK_AUTH");
  if (res.status === 429) throw new ApiError(429, `${name}'s request limit was reached. Wait a minute, then try again.`, "STOCK_LIMIT");
  if (res.status === 400 && source === "pixabay") throw new ApiError(400, "Pixabay did not accept the request. Check the API key in Settings.", "STOCK_AUTH");
  if (!res.ok) throw new ApiError(502, `${name} returned an error (${res.status}).`, "STOCK_ERROR");
  const value = (await res.json()) as T;
  cache.set(cacheKey, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return value;
}

// ---- Pexels ----

type PexelsFile = { quality: string | null; file_type: string; width: number | null; height: number | null; link: string };
type PexelsVideo = { id: number; url: string; image: string; duration: number; width: number; height: number; user?: { name?: string }; video_files: PexelsFile[] };
const pexelsBase = () => (process.env.PEXELS_BASE_URL || "https://api.pexels.com").replace(/\/+$/, "");
const ORIENTATION: Record<string, string> = { vertical: "portrait", horizontal: "landscape", square: "square" };

const fromPexels = (v: PexelsVideo): StockVideo => ({
  source: "pexels",
  id: v.id,
  pageUrl: v.url,
  thumbnail: v.image,
  duration: v.duration,
  author: v.user?.name ?? "a Pexels creator",
  width: v.width,
  height: v.height,
  files: (v.video_files ?? []).filter((f) => f.file_type === "video/mp4" && f.width && f.height).map((f) => ({ width: f.width!, height: f.height!, link: f.link })),
});

const pexels = {
  async search(key: string, q: string, format: string, perPage: number) {
    const params = new URLSearchParams({ query: q, per_page: String(perPage), orientation: ORIENTATION[format] ?? "portrait", size: "medium" });
    const res = await getJson<{ videos?: PexelsVideo[] }>("pexels", `${pexelsBase()}/v1/videos/search?${params}`, { authorization: key }, `pexels:s:${params}`);
    return (res.videos ?? []).map(fromPexels);
  },
  async get(key: string, id: number) {
    return fromPexels(await getJson<PexelsVideo>("pexels", `${pexelsBase()}/v1/videos/videos/${id}`, { authorization: key }, `pexels:v:${id}`));
  },
};

// ---- Pixabay ----

type PixabaySize = { url: string; width: number; height: number; size: number; thumbnail?: string };
type PixabayHit = { id: number; pageURL: string; duration: number; user: string; videos: Record<"large" | "medium" | "small" | "tiny", PixabaySize> };
const pixabayBase = () => (process.env.PIXABAY_BASE_URL || "https://pixabay.com/api").replace(/\/+$/, "");

const fromPixabay = (h: PixabayHit): StockVideo => {
  const sizes = Object.values(h.videos ?? {}).filter((v) => v?.url && v.width && v.height);
  const preview = h.videos?.small ?? h.videos?.tiny ?? sizes[0];
  return {
    source: "pixabay",
    id: h.id,
    pageUrl: h.pageURL,
    thumbnail: preview?.thumbnail ?? "",
    duration: h.duration,
    author: h.user || "a Pixabay creator",
    width: h.videos?.medium?.width ?? preview?.width ?? 0,
    height: h.videos?.medium?.height ?? preview?.height ?? 0,
    files: sizes.map((v) => ({ width: v.width, height: v.height, link: v.url })),
  };
};

const pixabay = {
  async search(key: string, q: string, format: string, perPage: number) {
    // Pixabay has no shape filter, so footage of the right shape is listed first. The renderer crops the rest to fit.
    const params = new URLSearchParams({ q, per_page: String(Math.max(3, perPage)), safesearch: "true", video_type: "film" });
    const res = await getJson<{ hits?: PixabayHit[] }>("pixabay", `${pixabayBase()}/videos/?key=${encodeURIComponent(key)}&${params}`, {}, `pixabay:s:${params}`);
    const wantTall = format === "vertical";
    const fits = (v: StockVideo) => (wantTall ? v.height > v.width : format === "square" ? Math.abs(v.width - v.height) < v.width * 0.2 : v.width > v.height);
    const all = (res.hits ?? []).map(fromPixabay).filter((v) => v.files.length);
    return [...all.filter(fits), ...all.filter((v) => !fits(v))].slice(0, perPage);
  },
  async get(key: string, id: number) {
    const res = await getJson<{ hits?: PixabayHit[] }>("pixabay", `${pixabayBase()}/videos/?key=${encodeURIComponent(key)}&id=${id}`, {}, `pixabay:v:${id}`);
    const hit = res.hits?.[0];
    if (!hit) throw new ApiError(404, "Pixabay no longer has this video. Choose another.", "STOCK_ERROR");
    return fromPixabay(hit);
  },
};

/** Pexels is used when its key is set, because it can filter by shape. Otherwise Pixabay. */
export async function stockSource(): Promise<{ source: StockSource; key: string } | null> {
  const [pexelsKey, pixabayKey] = await Promise.all([getPexelsKey(), getPixabayKey()]);
  if (pexelsKey) return { source: "pexels", key: pexelsKey };
  if (pixabayKey) return { source: "pixabay", key: pixabayKey };
  return null;
}

async function keyFor(source?: StockSource) {
  const found = source ? { source, key: source === "pexels" ? await getPexelsKey() : await getPixabayKey() } : await stockSource();
  if (!found?.key) throw new ApiError(400, "Add a free Pixabay API key in Settings to use stock video.", "STOCK_NOT_CONFIGURED");
  return found as { source: StockSource; key: string };
}

const api = { pexels, pixabay };

export async function searchStock(query: string, format: string, perPage = 12): Promise<StockResult[]> {
  const q = query.trim().slice(0, 100);
  if (!q) throw new ApiError(400, "Enter what the footage should show.", "VALIDATION");
  const { source, key } = await keyFor();
  const videos = await api[source].search(key, q, format, perPage);
  return videos.map(({ files: _files, ...r }) => r);
}

/** The file closest to the video's frame size, so it is sharp but not needlessly large. */
export function bestFile(files: StockFile[], format: string) {
  const target = Math.max(...Object.values(TARGET[format] ?? TARGET.vertical));
  const usable = files.filter((f) => f.width && f.height && /^https?:\/\//.test(f.link));
  const score = (f: StockFile) => Math.abs(Math.max(f.width, f.height) - target) + (Math.max(f.width, f.height) < target * 0.6 ? 5000 : 0);
  return usable.sort((a, b) => score(a) - score(b))[0] ?? null;
}

const TRUSTED_HOSTS: Record<StockSource, RegExp> = {
  pexels: /(^|\.)pexels\.com$|(^|\.)vimeocdn\.com$/,
  pixabay: /(^|\.)pixabay\.com$/,
};

/** Downloads one stock video into the library and puts it in the scene. */
export async function useStockClip(projectId: string, sceneIndex: number, videoId: number, source?: StockSource) {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, projectId));
  if (!project?.plan) throw new ApiError(404, "Video project not found.", "NOT_FOUND");
  if (!project.plan.scenes[sceneIndex]) throw new ApiError(400, "That scene does not exist.", "NO_SCENE");
  const { source: from, key } = await keyFor(source);
  const name = NAME[from];
  const video = await api[from].get(key, videoId);
  const file = bestFile(video.files, project.format);
  if (!file) throw new ApiError(502, `${name} has no MP4 file for this video. Choose another.`, "STOCK_ERROR");
  // The file link comes from the site's own answer, and only that site's hosts are accepted.
  const link = new URL(file.link);
  const trusted = link.protocol === "https:" && TRUSTED_HOSTS[from].test(link.hostname);
  if (!trusted && !(process.env.NODE_ENV === "test" && process.env.PM_TEST_ALLOW_LOCAL_FETCH === "1")) {
    throw new ApiError(502, `${name} returned a file on an unexpected host.`, "STOCK_ERROR");
  }
  let res: Response;
  try {
    res = await fetch(file.link, { signal: AbortSignal.timeout(180000) });
  } catch {
    throw new ApiError(502, `Could not download the clip from ${name}.`, "STOCK_ERROR");
  }
  if (!res.ok) throw new ApiError(502, `${name}'s file server returned an error (${res.status}).`, "STOCK_ERROR");
  if (Number(res.headers.get("content-length")) > MAX_BYTES) throw new ApiError(502, "That clip is too large. Choose a shorter one.", "STOCK_ERROR");
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_BYTES) throw new ApiError(502, "That clip is too large. Choose a shorter one.", "STOCK_ERROR");
  const resource = await createFileResource({
    title: `${project.title}, scene ${sceneIndex + 1} (stock: ${video.author})`,
    description: `Stock video by ${video.author} on ${name}: ${video.pageUrl}. Free to use under the ${name} license.`,
    category: "content",
    trustLevel: "external_research",
    fileName: "stock.mp4",
    data,
    sourceUrl: video.pageUrl,
    createdBy: "video",
  });
  const scenes = project.plan.scenes.map((s, i) => (i === sceneIndex ? { ...s, clipResourceId: resource.id } : s));
  await db.update(schema.videoProjects).set({ plan: { ...project.plan, scenes }, ...(project.status === "rendered" ? { status: "planned" } : {}), updatedAt: new Date() }).where(eq(schema.videoProjects.id, project.id));
  await logActivity({ action: "Stock clip added", detail: `${project.title}, scene ${sceneIndex + 1}: video by ${video.author} on ${name}`, actor: "user" });
  return { resourceId: resource.id, author: video.author, pageUrl: video.pageUrl, source: from };
}

/** Gives every scene without footage a different stock clip, found from its description. */
export async function fillWithStock(projectId: string, only?: number[]) {
  const db = await getDb();
  const [project] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, projectId));
  if (!project?.plan) throw new ApiError(404, "Video project not found.", "NOT_FOUND");
  const used = new Set<string>();
  const filled: number[] = [];
  const missed: number[] = [];
  for (const [i, scene] of project.plan.scenes.entries()) {
    if (scene.clipResourceId || (only && !only.includes(i))) continue;
    // The scene's own search words come first, because they were written for stock search.
    const query = stockKeywords(scene.stockQuery ?? "", 4) || stockKeywords(`${scene.visual} ${scene.onScreenText}`) || stockKeywords(project.title);
    let results = query ? await searchStock(query, project.format, 8) : [];
    // A too-specific search gets a second, shorter try.
    if (!results.length && query.split(" ").length > 2) results = await searchStock(query.split(" ").slice(0, 2).join(" "), project.format, 8);
    const pick = results.find((r) => !used.has(`${r.source}:${r.id}`) && r.duration >= Math.min(3, scene.durationSec));
    if (!pick) {
      missed.push(i + 1);
      continue;
    }
    used.add(`${pick.source}:${pick.id}`);
    await useStockClip(projectId, i, pick.id, pick.source);
    filled.push(i + 1);
  }
  return { filled, missed };
}

const PHOTO_HOSTS = /(^|\.)pexels\.com$|(^|\.)pixabay\.com$/;

/**
 * A free stock photo for a post or scene, from Pexels or Pixabay. Real photos look far better than
 * low-quality AI pictures. Returns null when no key is set or nothing fits.
 */
export async function stockPhoto(query: string, format: "vertical" | "square" | "horizontal", skip = 0): Promise<{ data: Buffer; credit: string } | null> {
  const found = await stockSource();
  const q = stockKeywords(query, 4);
  if (!found || !q) return null;
  let candidates: { link: string; credit: string }[] = [];
  if (found.source === "pexels") {
    const params = new URLSearchParams({ query: q, per_page: "10", orientation: ORIENTATION[format] ?? "portrait" });
    const res = await getJson<{ photos?: { src?: { large2x?: string; portrait?: string; original?: string }; photographer?: string; url?: string }[] }>("pexels", `${pexelsBase()}/v1/search?${params}`, { authorization: found.key }, `pexels:p:${params}`);
    candidates = (res.photos ?? []).map((p) => ({ link: p.src?.large2x ?? p.src?.original ?? "", credit: `Photo by ${p.photographer ?? "a Pexels creator"} on Pexels (${p.url ?? ""})` }));
  } else {
    const params = new URLSearchParams({ q, per_page: "10", image_type: "photo", safesearch: "true", orientation: format === "horizontal" ? "horizontal" : "vertical" });
    const res = await getJson<{ hits?: { largeImageURL?: string; user?: string; pageURL?: string }[] }>("pixabay", `${pixabayBase()}/?key=${encodeURIComponent(found.key)}&${params}`, {}, `pixabay:p:${params}`);
    candidates = (res.hits ?? []).map((h) => ({ link: h.largeImageURL ?? "", credit: `Photo by ${h.user ?? "a Pixabay creator"} on Pixabay (${h.pageURL ?? ""})` }));
  }
  candidates = candidates.filter((c) => {
    try {
      const u = new URL(c.link);
      return u.protocol === "https:" && (PHOTO_HOSTS.test(u.hostname) || (process.env.NODE_ENV === "test" && process.env.PM_TEST_ALLOW_LOCAL_FETCH === "1"));
    } catch {
      return false;
    }
  });
  const pick = candidates[skip % Math.max(1, candidates.length)];
  if (!pick) return null;
  const res = await fetch(pick.link, { signal: AbortSignal.timeout(60000) }).catch(() => null);
  if (!res?.ok) return null;
  const data = Buffer.from(await res.arrayBuffer());
  return data.length > 30 * 1024 * 1024 ? null : { data, credit: pick.credit };
}

/** For tests: forget cached answers. */
export const clearStockCache = () => cache.clear();
