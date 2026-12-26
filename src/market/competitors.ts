// Opens each competitor's own website, so what is said about them comes from their pages and not from the AI's memory.
import { fetchPublic, readPage } from "@/ads/brand-scan";
import { hostOf } from "@/ads/brand";
import type { Competitor } from "@/db/schema";
import { parseHandle } from "@/instagram/accounts";
import type { SearchHit } from "./search";

export const MAX_COMPETITORS = 5;

/** The Instagram accounts a page links to, the most linked one first. */
export function instagramLinks(html: string): string[] {
  const count = new Map<string, number>();
  for (const m of html.matchAll(/https?:\/\/(?:www\.)?instagram\.com\/[^\s"'<>\\]+/gi)) {
    const handle = parseHandle(m[0]);
    if (handle) count.set(handle, (count.get(handle) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h);
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** An account from search results counts only when its username or title carries the company's name. */
export function instagramInHits(name: string, hits: SearchHit[]): string | null {
  const want = plain(name);
  if (want.length < 3) return null;
  for (const h of hits) {
    if (!/(^|\.)instagram\.com$/.test(hostOf(h.url))) continue;
    const handle = parseHandle(h.url);
    if (handle && (plain(handle).includes(want) || plain(h.title).startsWith(want))) return handle;
  }
  return null;
}

export type Inspected = { competitor: Competitor; text: string };

/** A website counts as checked only when it opens and names the company, so a wrong address is not studied. */
export async function inspectCompetitor(c: Competitor): Promise<Inspected> {
  const first = plain(c.name.split(/\s+/).find((w) => plain(w).length > 2) ?? c.name);
  // An address that was not confirmed stays only when the company's name is in it. Many sites refuse automated readers.
  const none = { competitor: { ...c, url: plain(hostOf(c.url ?? "")).includes(first) ? c.url : undefined, checked: false }, text: "" };
  if (!c.url) return none;
  try {
    const page = await fetchPublic(/^https?:\/\//i.test(c.url) ? c.url : `https://${c.url}`);
    if (!page.type.includes("html")) return none;
    const facts = readPage(page.url, page.body);
    if (!plain(`${hostOf(page.url)} ${facts.title} ${facts.siteName ?? ""} ${facts.text}`).includes(first)) return none;
    return { competitor: { ...c, url: page.url, checked: true, instagram: instagramLinks(page.body)[0] }, text: `${facts.title}. ${facts.description} ${facts.text}`.slice(0, 1500) };
  } catch {
    return none;
  }
}
