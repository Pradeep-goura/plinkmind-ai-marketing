// Reads other accounts' recent posts with Meta's official Business Discovery API, and finds the ones that did
// clearly better than that account's usual post. Instagram itself is never scraped.
import sharp from "sharp";
import { graph, MetaError } from "@/ads/meta";
import { assertPublicUrl } from "@/ai/tools";
import type { ChatImage } from "@/ai/llm";
import type { InstagramKind } from "@/db/schema";
import type { MetaConfig } from "@/lib/settings";

export type IgPost = { id: string; kind: InstagramKind; caption: string; permalink?: string; at: Date; likes: number | null; comments: number | null; views: number | null; picture?: string };
export type RatedPost = IgPost & { times: number | null; measure: "views" | "likes and comments" };
export type IgAccount = { followers?: number; posts: IgPost[] };

const POSTS = 40;
/** A group smaller than this has no meaningful "usual" post. */
const MIN_GROUP = 5;
/** Newer posts are still collecting views, so they are not compared. */
const SETTLED_MS = 48 * 3600 * 1000;
export const STANDOUT = 1.5;

/** Why links cannot be read now, or null when they can. */
export function linkProblem(cfg: MetaConfig): string | null {
  if (!cfg.accessToken) return "Add a Meta access token in Settings to read accounts from their links.";
  if (!/^\d+$/.test(cfg.instagramUserId)) return "Add your Instagram account ID in Settings, under Meta, to read accounts from their links.";
  return null;
}

type RawMedia = { id: string; caption?: string; media_type?: string; media_product_type?: string; permalink?: string; timestamp?: string; like_count?: number; comments_count?: number; view_count?: number; media_url?: string; thumbnail_url?: string };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toPost(m: RawMedia): IgPost {
  const kind: InstagramKind = m.media_product_type === "REELS" || m.media_type === "VIDEO" ? "reel" : m.media_type === "CAROUSEL_ALBUM" ? "carousel" : "image";
  return { id: m.id, kind, caption: (m.caption ?? "").slice(0, 400), permalink: m.permalink, at: new Date(m.timestamp ?? 0), likes: num(m.like_count), comments: num(m.comments_count), views: num(m.view_count), picture: kind === "reel" ? m.thumbnail_url : (m.media_url ?? m.thumbnail_url) };
}

/** Reads one public professional account. "handle" must come from parseHandle, because it goes into the query. */
export async function readAccount(cfg: MetaConfig, handle: string): Promise<IgAccount> {
  const ask = async (views: boolean) => {
    const media = `id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,${views ? "view_count," : ""}media_url,thumbnail_url`;
    const r = await graph<{ business_discovery?: { followers_count?: number; media?: { data?: RawMedia[] } } }>(cfg, "GET", cfg.instagramUserId, { fields: `business_discovery.username(${handle}){followers_count,media.limit(${POSTS}){${media}}}` });
    return { followers: r.business_discovery?.followers_count, posts: (r.business_discovery?.media?.data ?? []).map(toPost) };
  };
  try {
    return await ask(true);
  } catch (err) {
    // Views need one more permission than likes. Without it, likes and comments still show what works.
    if (err instanceof MetaError && err.code === "PERMISSION") return ask(false);
    throw err;
  }
}

export function median(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Compares each post with the usual (median) post of the same kind on the same account. */
export function ratePosts(posts: IgPost[], now = Date.now()): RatedPost[] {
  const settled = posts.filter((p) => now - p.at.getTime() >= SETTLED_MS);
  return posts.map((p) => {
    const group = settled.filter((x) => x.kind === p.kind);
    const byViews = p.kind === "reel" && group.filter((x) => x.views !== null).length >= Math.max(MIN_GROUP, group.length / 2);
    const value = (x: IgPost) => (byViews ? x.views : x.likes === null ? null : x.likes + (x.comments ?? 0));
    const values = group.map(value).filter((v): v is number => v !== null);
    const mine = value(p);
    const usual = values.length >= MIN_GROUP ? median(values) : 0;
    const times = usual > 0 && mine !== null && group.includes(p) ? Math.round((mine / usual) * 10) / 10 : null;
    return { ...p, times, measure: byViews ? "views" : "likes and comments" };
  });
}

/** The posts worth looking at: the standouts, and usual ones to compare them with. */
export function pickPosts(rated: RatedPost[], each = 6) {
  const withTimes = rated.filter((p) => p.times !== null);
  const best = withTimes.filter((p) => p.times! >= STANDOUT).sort((a, b) => b.times! - a.times!).slice(0, each);
  const usual = (withTimes.length ? withTimes.filter((p) => p.times! < STANDOUT) : rated)
    .sort((a, b) => (withTimes.length ? Math.abs(a.times! - 1) - Math.abs(b.times! - 1) : b.at.getTime() - a.at.getTime()))
    .slice(0, each);
  return { best, usual };
}

const MAX_PICTURE = 12 * 1024 * 1024;

/** Downloads a post's picture, or returns null. A missing one only means that post is studied from its caption. */
export async function downloadPicture(url: string | undefined): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const res = await fetch(await assertPublicUrl(url), { redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > MAX_PICTURE) return null;
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_PICTURE) return null;
    await sharp(data).metadata();
    return data;
  } catch {
    return null;
  }
}

const toImage = (data: Buffer): ChatImage => ({ mime: "image/jpeg", data: data.toString("base64") });

/**
 * Puts several pictures on one numbered sheet, so the AI can compare them and the request stays small.
 * "labels" go in the corner of each tile and match the list in the prompt.
 */
export async function contactSheet(pictures: { label: string; data: Buffer }[], tile = { width: 480, height: 600 }): Promise<ChatImage> {
  const columns = Math.min(3, pictures.length);
  const gap = 12;
  const rows = Math.ceil(pictures.length / columns);
  const layers = await Promise.all(
    pictures.map(async (p, i) => {
      const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="44"><rect width="64" height="44" fill="#000"/><text x="32" y="31" font-family="Arial, DejaVu Sans, sans-serif" font-size="26" font-weight="700" fill="#fff" text-anchor="middle">${p.label.replace(/[^\w]/g, "")}</text></svg>`);
      const input = await sharp(p.data).rotate().resize(tile.width, tile.height, { fit: "contain", background: "#808080" }).flatten({ background: "#808080" }).composite([{ input: label, left: 0, top: 0 }]).jpeg({ quality: 88 }).toBuffer();
      return { input, left: (i % columns) * (tile.width + gap), top: Math.floor(i / columns) * (tile.height + gap) };
    }),
  );
  const width = columns * tile.width + (columns - 1) * gap;
  const height = rows * tile.height + (rows - 1) * gap;
  return toImage(await sharp({ create: { width, height, channels: 3, background: "#808080" } }).composite(layers).jpeg({ quality: 84 }).toBuffer());
}

/** The owner's screenshots as at most "slots" images. One each when they fit, otherwise shared sheets. */
export async function shotImages(shots: Buffer[], slots: number): Promise<ChatImage[]> {
  if (shots.length <= slots) return Promise.all(shots.map(async (s) => toImage(await sharp(s).resize(1280, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer())));
  const per = Math.ceil(shots.length / slots);
  const groups = Array.from({ length: Math.ceil(shots.length / per) }, (_, i) => shots.slice(i * per, (i + 1) * per));
  return Promise.all(groups.map((g, gi) => contactSheet(g.map((data, i) => ({ label: `S${gi * per + i + 1}`, data })), { width: 640, height: 1100 })));
}
