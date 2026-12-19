// Reads facts from a website's pages with plain code: the SEO basics, how a visitor can buy or get in touch, and
// the fonts. Nothing here is guessed by the AI. Rankings, traffic and page speed are not measured here.
import type { FunnelFacts, SeoBaseline, SeoIssue, SeoPage } from "@/db/schema";
import { htmlToText } from "@/ai/tools";

export type RawPage = { url: string; html: string };

const tagAttr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((v) => v !== undefined);
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, "gi")) ?? [];
const meta = (html: string, key: string) => {
  const tag = tags(html, "meta").find((t) => (tagAttr(t, "name") ?? tagAttr(t, "property"))?.toLowerCase() === key);
  return tag ? (tagAttr(tag, "content") ?? "") : "";
};

export function readSeoPage({ url, html }: RawPage): SeoPage {
  const title = htmlToText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const body = /<body[^>]*>([\s\S]*)/i.exec(html)?.[1] ?? html;
  const images = tags(body, "img");
  const types = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].flatMap((m) => [...m[1].matchAll(/"@type"\s*:\s*"([^"]+)"/g)].map((t) => t[1]));
  return {
    url,
    title,
    titleLength: title.length,
    descriptionLength: htmlToText(meta(html, "description")).length,
    h1: tags(body, "h1").length,
    words: htmlToText(body).split(/\s+/).filter(Boolean).length,
    images: images.length,
    // An empty alt is correct for a decorative picture. Only a missing one is a problem.
    imagesWithoutAlt: images.filter((t) => !/\salt(\s*=|\s|\/?>)/i.test(t)).length,
    canonical: tags(html, "link").some((t) => /\brel\s*=\s*["']?canonical/i.test(t)),
    noindex: /noindex/i.test(meta(html, "robots")),
    structuredData: [...new Set(types)].slice(0, 10),
  };
}

const COST = { high: 12, medium: 6, low: 3 } as const;

/** A baseline to measure later weeks against. The score starts at 100 and loses points for each kind of problem. */
export function seoBaseline(raw: RawPage[], site: { robots: boolean; sitemap: boolean }): SeoBaseline {
  const pages = raw.map(readSeoPage);
  const https = raw.every((p) => p.url.startsWith("https://"));
  const issues: SeoIssue[] = [];
  const path = (u: string) => new URL(u).pathname;
  const check = (level: SeoIssue["level"], problem: string, fix: string, bad: SeoPage[]) => {
    if (bad.length) issues.push({ level, problem, fix, pages: bad.map((p) => path(p.url)) });
  };
  const titles = new Map<string, number>();
  for (const p of pages) if (p.title) titles.set(p.title, (titles.get(p.title) ?? 0) + 1);

  check("high", "Hidden from Google (noindex)", "Remove the noindex tag if people should find this page.", pages.filter((p) => p.noindex));
  check("high", "No page title", "Add a title of 30 to 60 characters with what the page offers.", pages.filter((p) => !p.title));
  check("high", "Very little text that Google can read", "Show the main text in the page itself, not only after JavaScript runs.", pages.filter((p) => p.words < 60));
  check("medium", "No description for search results", "Write 120 to 155 characters that give a reason to click.", pages.filter((p) => !p.descriptionLength));
  check("medium", "No main heading (H1)", "Add one H1 that says what the page is about.", pages.filter((p) => p.h1 === 0));
  check("medium", "Same title on more than one page", "Give every page its own title.", pages.filter((p) => (titles.get(p.title) ?? 0) > 1));
  check("low", "Title is too long or too short", "Aim for 30 to 60 characters.", pages.filter((p) => p.title && (p.titleLength > 65 || p.titleLength < 15)));
  check("low", "More than one main heading (H1)", "Keep one H1 and make the others H2.", pages.filter((p) => p.h1 > 1));
  check("low", "Pictures without a text description", "Add alt text that says what the picture shows.", pages.filter((p) => p.imagesWithoutAlt > 0));
  check("low", "No canonical link", "Add a canonical link so Google knows the main address of the page.", pages.filter((p) => !p.canonical));
  if (!https) issues.push({ level: "high", problem: "The site does not use https", fix: "Turn on an SSL certificate. Most hosts give one for free.", pages: ["/"] });
  if (!site.sitemap) issues.push({ level: "medium", problem: "No sitemap found", fix: "Add /sitemap.xml and submit it in Google Search Console.", pages: ["/sitemap.xml"] });
  if (!site.robots) issues.push({ level: "low", problem: "No robots.txt found", fix: "Add /robots.txt with a link to the sitemap.", pages: ["/robots.txt"] });
  if (!pages.some((p) => p.structuredData.length)) issues.push({ level: "low", problem: "No structured data", fix: "Add Organization and Product or FAQ data so search results can show more.", pages: ["/"] });
  return { score: Math.max(0, 100 - issues.reduce((sum, i) => sum + COST[i.level], 0)), pages, issues, robots: site.robots, sitemap: site.sitemap, https };
}

const TRACKERS: [string, RegExp][] = [
  ["Google Analytics or Tag Manager", /googletagmanager\.com|google-analytics\.com|gtag\(/i],
  ["Meta Pixel", /connect\.facebook\.net|fbq\(/i],
  ["LinkedIn Insight", /snap\.licdn\.com/i],
  ["Microsoft Clarity", /clarity\.ms/i],
  ["Hotjar", /hotjar\.com/i],
  ["Plausible", /plausible\.io/i],
  ["Vercel Analytics", /_vercel\/insights/i],
];
const MONEY = /(?:₹|\$|€|£|\bRs\.?|\bINR|\bUSD)\s?\d/i;

/** How a visitor can buy or get in touch, as far as the pages that were read show it. */
export function funnelFacts(raw: RawPage[]): FunnelFacts {
  const html = raw.map((p) => p.html).join("\n");
  const text = raw.map((p) => htmlToText(p.html)).join("\n");
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/gi)].map((m) => m[0]).filter((f) => !/role=["']search|type=["']search/i.test(f));
  return {
    prices: MONEY.test(text),
    form: forms.length > 0,
    email: /mailto:/i.test(html),
    phone: /href=["']tel:/i.test(html),
    whatsapp: /wa\.me\/|api\.whatsapp\.com/i.test(html),
    booking: /calendly\.com|cal\.com\/|calendar\.app\.google|tidycal\.com|savvycal\.com|href=["'][^"']*\/(?:book|schedule)(?:-[\w-]+)?\/?["'?#]/i.test(html),
    // Links, payment scripts and buttons only. The word "checkout" in a sentence does not sell anything.
    checkout: /href=["'][^"']*\/(?:cart|checkout)\b|checkout\.razorpay\.com|rzp\.io|(?:js|buy|checkout)\.stripe\.com|cdn\.shopify\.com|>\s*(?:add to cart|buy now)\s*</i.test(html),
    newsletter: /newsletter|subscribe/i.test(text) && forms.some((f) => /type=["']email/i.test(f)),
    testimonials: /testimonial|what our (customers|clients) say|customer stories|case stud/i.test(text),
    analytics: TRACKERS.filter(([, re]) => re.test(html)).map(([name]) => name),
  };
}

/** The fonts a site names most often in its CSS. */
export function readFonts(css: string): string[] {
  const generic = /^(inherit|initial|unset|serif|sans-serif|monospace|cursive|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|segoe ui|arial|helvetica|helvetica neue|roboto mono fallback|var\(.*|.*fallback.*|apple color emoji|.*emoji.*|.*symbol.*)$/i;
  const count = new Map<string, number>();
  for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const name = m[1].split(",").map((f) => f.replace(/["']|!important/g, "").trim()).find((f) => f && !generic.test(f));
    if (name && name.length < 40) count.set(name, (count.get(name) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
}

/** True when a price the AI reported can be found on the pages, so an invented price never gets through. */
export function priceOnSite(price: string, text: string) {
  const clean = (s: string) => s.toLowerCase().replace(/[,\s]/g, "");
  const amounts = clean(price).match(/\d+(?:\.\d+)?/g);
  const hay = clean(text);
  if (amounts) return amounts.every((n) => new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}(?!\\d)`).test(hay));
  return Boolean(price.trim()) && hay.includes(clean(price));
}
