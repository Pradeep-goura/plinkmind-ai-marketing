// Learns a brand from its website: name, products, audience, tone and colors.
// Pages are read with the same private-address protection as the agents' fetch_url tool.
import { z } from "zod";
import type { BrandProfile } from "@/db/schema";
import { assertPublicUrl, htmlToText } from "@/ai/tools";
import { aiJson, asList, asText } from "./ai";
import { quiet, type Say } from "./log";

const MAX_PAGE_BYTES = 2 * 1024 * 1024;

export class ScanError extends Error {}

/** Reads one public page, following up to four redirects and checking every hop. */
export async function fetchPublic(raw: string, accept = "text/html"): Promise<{ url: string; type: string; body: string }> {
  let current = raw;
  for (let hop = 0; hop < 5; hop++) {
    let url: URL;
    try {
      url = await assertPublicUrl(current);
    } catch (err) {
      throw new ScanError(err instanceof Error ? err.message : "That link cannot be read.");
    }
    let res: Response;
    try {
      res = await fetch(url, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (compatible; PlinkmindBrandScan/1.0)", accept }, signal: AbortSignal.timeout(20000) });
    } catch {
      throw new ScanError(`Could not reach ${url.host}. Check the address.`);
    }
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, url).toString();
      continue;
    }
    if (!res.ok) throw new ScanError(`${url.host} answered with HTTP ${res.status}.`);
    const declared = Number(res.headers.get("content-length"));
    if (declared > MAX_PAGE_BYTES) throw new ScanError("That page is too large to read.");
    const body = (await res.text()).slice(0, MAX_PAGE_BYTES);
    return { url: url.toString(), type: res.headers.get("content-type") ?? "", body };
  }
  throw new ScanError("That link redirects too many times.");
}

const attr = (tag: string, name: string) => new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, "i").exec(tag)?.[1];

function metaContent(html: string, key: string) {
  for (const tag of html.match(/<meta[^>]+>/gi) ?? []) {
    if ((attr(tag, "name") ?? attr(tag, "property"))?.toLowerCase() === key) return attr(tag, "content");
  }
  return undefined;
}

function hexToRgb(hex: string) {
  const h = hex.length === 4 ? hex.slice(1).split("").map((c) => c + c).join("") : hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function saturation([r, g, b]: number[]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}
const lightness = ([r, g, b]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Picks brand colors from the CSS a site uses most: the most used vivid color, and the darkest used color for text. */
export function pickPalette(css: string, themeColor?: string): { primary: string; ink: string; accent?: string } | null {
  const counts = new Map<string, number>();
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const hex = `#${m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1]}`.toUpperCase();
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  if (themeColor && /^#[0-9a-f]{6}$/i.test(themeColor)) counts.set(themeColor.toUpperCase(), (counts.get(themeColor.toUpperCase()) ?? 0) + 25);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const vivid = ranked.filter(([hex]) => {
    const rgb = hexToRgb(hex);
    return saturation(rgb) > 0.35 && lightness(rgb) > 0.12 && lightness(rgb) < 0.85;
  });
  if (!vivid.length) return null;
  const dark = ranked.filter(([hex]) => lightness(hexToRgb(hex)) < 0.2).sort((a, b) => lightness(hexToRgb(a[0])) - lightness(hexToRgb(b[0])));
  return { primary: vivid[0][0], ink: dark[0]?.[0] ?? "#14123F", accent: vivid[1]?.[0] };
}

export type PageFacts = { url: string; title: string; description: string; siteName?: string; themeColor?: string; logoUrl?: string | null; text: string; css: string; links: { href: string; label: string }[] };

export function readPage(url: string, html: string): PageFacts {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? "";
  const links = [...html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ href: m[1], label: htmlToText(m[2]).slice(0, 60) }));
  const icon = (html.match(/<link[^>]+>/gi) ?? []).find((t) => /rel=["'][^"']*(apple-touch-icon|icon)/i.test(t));
  const logoRaw = metaContent(html, "og:image") ?? (icon ? attr(icon, "href") : undefined);
  const inlineCss = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n") + [...html.matchAll(/style=["']([^"']+)["']/gi)].map((m) => m[1]).join("\n");
  return {
    url,
    title: htmlToText(title),
    description: metaContent(html, "description") ?? metaContent(html, "og:description") ?? "",
    siteName: metaContent(html, "og:site_name"),
    themeColor: metaContent(html, "theme-color"),
    logoUrl: logoRaw ? new URL(logoRaw, url).toString() : null,
    text: htmlToText(html).slice(0, 9000),
    css: inlineCss,
    links,
  };
}

const profileSchema = z.object({
  name: z.unknown().transform(asText),
  oneLiner: z.unknown().transform(asText),
  products: z.unknown().transform(asList),
  audience: z.unknown().transform(asText),
  tone: z.unknown().transform(asList),
  valueProps: z.unknown().transform(asList),
  proofPoints: z.unknown().transform(asList).optional(),
  offers: z.unknown().transform(asList).optional(),
  avoid: z.unknown().transform(asList).optional(),
});

/** Scans a website and returns a brand profile. Reads the homepage plus up to two pages about the product. */
export async function scanBrand(rawUrl: string, say: Say = quiet): Promise<BrandProfile> {
  const start = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
  await say(`Opening ${start}`);
  const home = await fetchPublic(start);
  if (!home.type.includes("html")) throw new ScanError("That link is not a web page.");
  const facts = readPage(home.url, home.body);
  const origin = new URL(home.url).origin;

  // A couple of inner pages often explain the product better than the homepage.
  const inner = facts.links
    .map((l) => ({ ...l, abs: (() => { try { return new URL(l.href, origin); } catch { return null; } })() }))
    .filter((l) => l.abs && l.abs.origin === origin && /about|product|feature|pricing|solution|service|how/i.test(`${l.label} ${l.abs.pathname}`))
    .map((l) => l.abs!.toString())
    .filter((v, i, a) => a.indexOf(v) === i && v !== home.url)
    .slice(0, 2);
  const extra: string[] = [];
  for (const link of inner) {
    try {
      const page = await fetchPublic(link);
      if (page.type.includes("html")) extra.push(`Page ${link}:\n${htmlToText(page.body).slice(0, 4000)}`);
    } catch {
      /* an inner page that fails is skipped */
    }
  }

  await say(extra.length ? `Read the homepage and ${extra.length} more page(s): ${inner.map((u) => new URL(u).pathname).join(", ")}` : "Read the homepage");
  // Colors come from the site's own CSS, including up to two of its stylesheets.
  let css = facts.css;
  const sheets = [...home.body.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi)].map((m) => attr(m[0], "href")).filter(Boolean).slice(0, 2) as string[];
  for (const href of sheets) {
    try {
      const sheet = await fetchPublic(new URL(href, origin).toString(), "text/css");
      css += `\n${sheet.body.slice(0, 400000)}`;
    } catch {
      /* colors fall back to the defaults */
    }
  }
  const palette = pickPalette(css, facts.themeColor) ?? { primary: "#3A2BE0", ink: "#14123F" };

  await say(pickPalette(css, facts.themeColor) ? `Picked brand colors from the site's styles: ${palette.primary} and ${palette.ink}` : "Could not find brand colors in the site's styles, so default colors are used");
  await say("Writing the brand profile from what the site says");
  const ai = await aiJson({
    purpose: "brand scan",
    temperature: 0.3,
    schema: profileSchema,
    system: "You are a brand strategist. Describe a company from its own website text only. Do not invent products, numbers, customers or awards. If something is not on the pages, leave that list empty.",
    prompt: `Website: ${home.url}
Title: ${facts.title}
Site name: ${facts.siteName ?? ""}
Description: ${facts.description}

Homepage text:
${facts.text}

${extra.join("\n\n")}

Return JSON with these keys:
"name" (the brand name), "oneLiner" (what it sells, in one plain sentence), "products" (list), "audience" (who it is for),
"tone" (3 to 5 single words for its voice, such as "warm", "technical"), "valueProps" (main benefits, as the site states them),
"proofPoints" (only facts the site states, such as named clients or numbers, with no additions), "offers" (discounts, trials or guarantees stated on the site),
"avoid" (claims or words the brand should not use, such as ones that would overpromise).`,
  });
  return {
    name: ai.name || facts.siteName || facts.title || new URL(home.url).hostname,
    url: home.url,
    oneLiner: ai.oneLiner,
    products: ai.products.slice(0, 8),
    audience: ai.audience,
    tone: ai.tone.slice(0, 5),
    valueProps: ai.valueProps.slice(0, 8),
    proofPoints: (ai.proofPoints ?? []).slice(0, 8),
    offers: (ai.offers ?? []).slice(0, 5),
    avoid: (ai.avoid ?? []).slice(0, 6),
    palette,
    logoUrl: facts.logoUrl,
  };
}
