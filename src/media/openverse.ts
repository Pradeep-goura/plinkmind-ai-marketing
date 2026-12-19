// Free photos from Openverse (openverse.org), with no key. Only public-domain pictures (CC0 or the Public Domain
// Mark) are used: posts go out without a photo credit, and these are the licences that need none.
import { stockKeywords } from "./stock";

const BASE = () => (process.env.OPENVERSE_URL || "https://api.openverse.org/v1").replace(/\/+$/, "");
/** Where Openverse's public-domain pictures are stored. Pictures from anywhere else are not downloaded. */
const HOSTS = /(^|\.)staticflickr\.com$|^upload\.wikimedia\.org$|^pd\.w\.org$|^images\.rawpixel\.com$|(^|\.)nasa\.gov$|^openverse\.org$/;
const MAX_BYTES = 25 * 1024 * 1024;

type Result = { url?: string; width?: number; height?: number; source?: string; license?: string; foreign_landing_url?: string; creator?: string };

const store = globalThis as unknown as { __pmOpenverse?: Map<string, { at: number; value: Result[] }>; __pmOpenverseRest?: number };
const cache = (store.__pmOpenverse ??= new Map());
const DAY = 24 * 3600 * 1000;

async function search(q: string): Promise<Result[]> {
  const hit = cache.get(q);
  if (hit && Date.now() - hit.at < DAY) return hit.value;
  const params = new URLSearchParams({ q, license: "cc0,pdm", page_size: "20", mature: "false" });
  if (Date.now() < (store.__pmOpenverseRest ?? 0)) throw new Error("Openverse's free daily limit is used up for now.");
  const res = await fetch(`${BASE()}/images/?${params}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30000) });
  if (res.status === 429) {
    // Without registration Openverse allows only a few searches a day. It is not asked again until it is ready.
    const wait = Number(/available in (\d+) seconds/.exec(await res.text())?.[1] ?? 3600);
    store.__pmOpenverseRest = Date.now() + Math.min(wait, 86400) * 1000;
    throw new Error("Openverse's free daily limit is used up for now.");
  }
  if (!res.ok) throw new Error(`Openverse returned an error (${res.status}).`);
  const value = ((await res.json()) as { results?: Result[] }).results ?? [];
  cache.set(q, { at: Date.now(), value });
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return value;
}

const allowed = (link: string) => {
  try {
    const u = new URL(link);
    if (process.env.NODE_ENV === "test" && (process.env.PM_TEST_ALLOW_LOCAL_FETCH === "1" || u.host === new URL(BASE()).host)) return true;
    return u.protocol === "https:" && HOSTS.test(u.hostname);
  } catch {
    return false;
  }
};

/** A large public-domain photo for the words, or null. "skip" picks a different photo for each slide or scene. */
export async function openversePhoto(query: string, format: "vertical" | "square" | "horizontal", skip = 0): Promise<{ data: Buffer; credit: string } | null> {
  // Long prompts find nothing, so the search starts narrow and widens.
  const words = stockKeywords(query, 4).split(" ").filter(Boolean);
  // When the words find nothing, a general photo is still better than a plain colour.
  const searches = [...new Set([words.join(" "), words.slice(0, 2).join(" "), words[0] ?? "", "technology people", "modern office"])];
  for (const q of searches) {
    if (!q) continue;
    const results = (await search(q)).filter((r) => r.url && allowed(r.url) && (r.width ?? 0) >= 800 && (r.height ?? 0) >= 600 && ["cc0", "pdm"].includes(r.license ?? ""));
    // Upright pictures first for posts and reels, so less is cut away.
    const fit = format === "horizontal" ? results : [...results].sort((a, b) => (b.height ?? 0) / (b.width ?? 1) - (a.height ?? 0) / (a.width ?? 1));
    for (let i = 0; i < Math.min(3, fit.length); i++) {
      const pick = fit[(skip + i) % fit.length];
      const res = await fetch(pick.url!, { signal: AbortSignal.timeout(60000) }).catch(() => null);
      if (!res?.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) continue;
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length > MAX_BYTES) continue;
      return { data, credit: `Public-domain photo${pick.creator ? ` by ${pick.creator}` : ""} from ${pick.source ?? "Openverse"} via Openverse (${pick.foreign_landing_url ?? pick.url})` };
    }
  }
  return null;
}

/** For tests: forget cached answers. */
export const clearOpenverseCache = () => {
  cache.clear();
  store.__pmOpenverseRest = 0;
};
