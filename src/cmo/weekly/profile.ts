// The business profile: what the company sells, to whom, at what price, and where its website loses people.
// The AI describes what the pages say. Prices, SEO and contact options are checked or measured by code.
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { BrandProfile, BusinessProfile, FunnelFacts, SeoBaseline } from "@/db/schema";
import { aiJson, asText } from "@/ads/ai";
import { fetchPublic, readPage } from "@/ads/brand-scan";
import { htmlToText } from "@/ai/tools";
import { funnelFacts, priceOnSite, readFonts, seoBaseline, type RawPage } from "./seo";
import { answerChecks, writeSiteFixes } from "@/market/answers";
import { list, rows, text } from "./shape";

export type ProfileRow = typeof schema.businessProfiles.$inferSelect;
export type Tell = (text: string, kind?: "done" | "error") => Promise<unknown>;

const PROFILE_DAYS = 30;
const MAX_INNER = 7;
/** Pages worth reading, the most useful first. */
const WORTH = [/pric|plan|package|fee/i, /product|service|solution|shop|course|program/i, /feature|how-it|how it|use-?case/i, /faq|question|help/i, /contact|book|demo|quote/i, /about|team|story/i, /case|client|customer|testimonial|work|portfolio/i, /blog|news|article/i];

const tryFetch = async (url: string, accept?: string) => {
  try {
    return await fetchPublic(url, accept);
  } catch {
    return null;
  }
};

/** Reads the homepage, its most useful inner pages, the stylesheets, robots.txt and the sitemap. */
export async function crawlSite(start: string) {
  const home = await fetchPublic(/^https?:\/\//i.test(start) ? start : `https://${start}`);
  const origin = new URL(home.url).origin;
  const facts = readPage(home.url, home.body);
  const [robots, sitemap] = await Promise.all([tryFetch(`${origin}/robots.txt`, "text/plain"), tryFetch(`${origin}/sitemap.xml`, "application/xml")]);
  // Some servers answer every address with the homepage, so the content is checked too.
  const hasRobots = Boolean(robots && /user-agent\s*:/i.test(robots.body) && !/<html/i.test(robots.body));
  const hasSitemap = Boolean(sitemap && /<(urlset|sitemapindex)\b/i.test(sitemap.body));

  const found = new Map<string, string>();
  const add = (href: string, label: string) => {
    try {
      const u = new URL(href, home.url);
      u.hash = "";
      // "/book?industry=retail" is the same page as "/book".
      u.search = "";
      if (u.origin !== origin || /\.(pdf|jpe?g|png|webp|svg|zip|mp4|xml)$/i.test(u.pathname)) return;
      const key = u.toString();
      if (key !== home.url && u.pathname !== "/" && !found.has(key)) found.set(key, `${label} ${u.pathname}`);
    } catch {
      /* not a link to a page */
    }
  };
  for (const l of facts.links) add(l.href, l.label);
  if (hasSitemap) for (const m of sitemap!.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) add(m[1].replace(/&amp;/g, "&"), "");
  const rank = (about: string) => {
    const i = WORTH.findIndex((re) => re.test(about));
    return i < 0 ? WORTH.length : i;
  };
  const inner: string[] = [];
  // One page of each kind first, so twenty product pages do not push out the price list.
  const seen = new Set<number>();
  const ranked = [...found.entries()].map(([url, about]) => ({ url, r: rank(about) })).sort((a, b) => a.r - b.r);
  for (const x of ranked) if (!seen.has(x.r) && inner.length < MAX_INNER) (seen.add(x.r), inner.push(x.url));
  for (const x of ranked) if (!inner.includes(x.url) && inner.length < MAX_INNER) inner.push(x.url);

  const pages: RawPage[] = [{ url: home.url, html: home.body }];
  for (const url of inner) {
    const page = await tryFetch(url);
    if (page?.type.includes("html") && !pages.some((p) => p.url === page.url)) pages.push({ url: page.url, html: page.body });
  }
  let css = facts.css;
  const sheets = (home.body.match(/<link[^>]+stylesheet[^>]*>/gi) ?? []).map((t) => /href\s*=\s*["']([^"']+)/i.exec(t)?.[1]).filter((h): h is string => Boolean(h)).slice(0, 3);
  for (const href of sheets) css += `\n${(await tryFetch(new URL(href, home.url).toString(), "text/css"))?.body.slice(0, 400000) ?? ""}`;
  return { pages, css, robots: hasRobots, robotsText: hasRobots ? robots!.body : "", sitemap: hasSitemap };
}

const profileSchema = z.object({
  // Required, so an empty answer is sent back instead of saved as an empty profile.
  valueProposition: z.unknown().transform(asText),
  positioning: text,
  products: rows({ name: text, description: text, price: text }, "name", 12),
  pricing: rows({ tier: text, price: text, includes: text }, "tier", 8),
  icps: rows({ name: text, role: text, trigger: text, pains: list, objections: list, goals: list }, "name", 4),
  voice: z.object({ traits: list, say: list, avoid: list }).catch({ traits: [], say: [], avoid: [] }),
  funnelGaps: rows({ stage: text, gap: text, fix: text }, "gap", 8),
});

const yes = (v: boolean) => (v ? "yes" : "not found");
export const describeFunnel = (f: FunnelFacts) =>
  `Prices shown: ${yes(f.prices)}. Contact or lead form: ${yes(f.form)}. Email link: ${yes(f.email)}. Phone link: ${yes(f.phone)}. WhatsApp link: ${yes(f.whatsapp)}. Booking link: ${yes(f.booking)}. Online checkout: ${yes(f.checkout)}. Newsletter sign-up: ${yes(f.newsletter)}. Testimonials or case studies: ${yes(f.testimonials)}. Visitor tracking: ${f.analytics.join(", ") || "not found"}.`;

export async function buildProfile(adProjectId: string, brand: BrandProfile, siteUrl: string, tell: Tell): Promise<ProfileRow> {
  const db = await getDb();
  await tell(`Reading ${new URL(brand.url).host} in depth: offers, prices, customers and SEO.`);
  const site = await crawlSite(brand.url || siteUrl);
  const seo: SeoBaseline = { ...seoBaseline(site.pages, site), answers: answerChecks(site.pages, site.robotsText) };
  const funnel = funnelFacts(site.pages);
  const pageText = site.pages.map((p) => ({ url: p.url, text: htmlToText(p.html) }));
  const all = pageText.map((p) => p.text).join("\n");
  const notes: string[] = [];
  if (all.split(/\s+/).length < 150) notes.push("The website shows very little text without JavaScript, so this profile is thin. Check it before relying on it.");

  const ai = await aiJson({
    purpose: "business profile",
    temperature: 0.2,
    schema: profileSchema,
    system: `You are a business analyst preparing a fact sheet about one company from its own website. Describe only what the pages show.
- Never invent a product, price, customer, number or award. If prices are not on the pages, return an empty "pricing" list and leave each product's "price" empty.
- An ICP is a person in a job or situation with a trigger that makes them look for this now. Pains and objections are your reasoned view from what the company sells; keep them specific to this company.
- A funnel gap is a place where an interested visitor gets stuck or leaves, based on the measured facts given to you. Do not claim something is missing when the facts say it was found.`,
    prompt: `Company: ${brand.name}. ${brand.oneLiner}
Measured on the pages that were read: ${describeFunnel(funnel)}
SEO problems found: ${seo.issues.map((i) => i.problem).join("; ") || "none"}

${pageText.map((p) => `Page ${p.url}:\n${p.text.slice(0, p.url === site.pages[0].url ? 6000 : 3000)}`).join("\n\n")}

Return JSON:
{"valueProposition": one sentence with the outcome the customer gets, "positioning": one sentence: for whom, what category, why this one,
"products": [{"name", "description", "price"}], "pricing": [{"tier", "price": exactly as written on the page, "includes"}],
"icps": [{"name", "role", "trigger", "pains": [], "objections": [], "goals": []}] (2 or 3),
"voice": {"traits": [3 to 5 words], "say": [phrases that fit], "avoid": [phrases that do not]},
"funnelGaps": [{"stage": "Reach"|"Trust"|"Action"|"Follow-up", "gap", "fix": one concrete step}] (2 to 5)}`,
  });

  const dropped = ai.pricing.filter((p) => !priceOnSite(p.price, all));
  if (dropped.length) notes.push(`${dropped.length} price${dropped.length > 1 ? "s" : ""} could not be found on the website, so ${dropped.length > 1 ? "they were" : "it was"} left out.`);
  const profile: BusinessProfile = {
    valueProposition: ai.valueProposition,
    positioning: ai.positioning,
    products: ai.products.filter((p) => p.name).map((p) => ({ ...p, price: p.price && priceOnSite(p.price, all) ? p.price : "" })),
    pricing: ai.pricing.filter((p) => priceOnSite(p.price, all)),
    icps: ai.icps.filter((p) => p.name),
    voice: { ...ai.voice, avoid: [...new Set([...brand.avoid, ...ai.voice.avoid])].slice(0, 10) },
    palette: brand.palette,
    fonts: readFonts(site.css),
  };
  // Extra help. The profile is saved without it when the AI is busy.
  const fixes = await writeSiteFixes(brand, site.pages, seo).catch(() => null);
  if (fixes) seo.fixes = fixes;
  const [last] = await db.select({ version: schema.businessProfiles.version }).from(schema.businessProfiles).where(eq(schema.businessProfiles.adProjectId, adProjectId)).orderBy(desc(schema.businessProfiles.version)).limit(1);
  const [row] = await db.insert(schema.businessProfiles).values({ adProjectId, version: (last?.version ?? 0) + 1, profile, seo, funnel, funnelGaps: ai.funnelGaps.filter((g) => g.gap), notes }).returning();
  await tell(`Business profile ready: ${profile.products.length} products, ${profile.pricing.length} prices, ${profile.icps.length} customer types. SEO basics ${seo.score}/100 over ${seo.pages.length} pages.${notes.length ? ` ${notes.join(" ")}` : ""}`, "done");
  return row;
}

export async function latestProfile(adProjectId: string): Promise<ProfileRow | null> {
  const db = await getDb();
  const [row] = await db.select().from(schema.businessProfiles).where(eq(schema.businessProfiles.adProjectId, adProjectId)).orderBy(desc(schema.businessProfiles.version)).limit(1);
  return row ?? null;
}

/** The saved profile, or a new one when it is missing or a month old. */
export async function ensureProfile(adProjectId: string, brand: BrandProfile, siteUrl: string, tell: Tell) {
  const row = await latestProfile(adProjectId);
  if (row && Date.now() - row.createdAt.getTime() < PROFILE_DAYS * 86400000) return row;
  return buildProfile(adProjectId, brand, siteUrl, tell);
}
