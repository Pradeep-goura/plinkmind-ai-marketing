// Market research for ads: who the competitors are, what customers say, and which angles competitors use.
// Sources are web search, the competitors' own websites and, when a Meta token is saved, Meta's public Ad Library.
import { z } from "zod";
import type { AdResearch, BrandProfile, CompetitorAd } from "@/db/schema";
import { getMetaConfig } from "@/lib/settings";
import { HOOK_PLAYBOOK } from "@/ai/playbook";
import { aiJson, asList, asText } from "./ai";
import { MetaError, searchAdLibrary } from "./meta";
import { quiet, type Say } from "./log";
import { analyseMarket } from "@/market/analysis";
import { inspectCompetitor, MAX_COMPETITORS, type Inspected } from "@/market/competitors";
import { searchKind, webSearch, type SearchHit } from "@/market/search";

const competitorsSchema = z.object({ competitors: z.array(z.object({ name: z.unknown().transform(asText), url: z.unknown().transform(asText).optional(), positioning: z.unknown().transform(asText).optional() })).max(8) });

const synthesisSchema = z.object({
  personas: z
    .array(
      z.object({
        name: z.unknown().transform(asText),
        summary: z.unknown().transform(asText),
        pains: z.unknown().transform(asList),
        desires: z.unknown().transform(asList),
        objections: z.unknown().transform(asList),
        hooks: z.unknown().transform(asList),
        underserved: z.unknown().transform((v) => v === true || v === "true").optional(),
      }),
    )
    .min(1)
    .max(5),
  angles: z.array(z.object({ name: z.unknown().transform(asText), why: z.unknown().transform(asText) })).max(10),
  gaps: z.unknown().transform(asList),
});

const daysSince = (iso?: string) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)) : undefined);

export async function runResearch(brand: BrandProfile, givenCompetitors: string[], say: Say = quiet, own: { siteFacts?: string; results?: string } = {}): Promise<AdResearch> {
  const notes: string[] = [];
  const sources: { title: string; url: string }[] = [];
  const kind = await searchKind();
  if (kind !== "live") notes.push(`Web search is not set up, so research uses the websites it can open${kind === "ai" ? ", a few searches through Groq" : ""} and the AI model's general knowledge. Add a free Tavily or Firecrawl key in Settings for live research.`);

  // 1. Competitors: the ones the person named, otherwise found from the web.
  let competitors: AdResearch["competitors"] = givenCompetitors.filter(Boolean).slice(0, 6).map((name) => (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(name.trim()) ? { name, url: name.trim() } : { name }));
  if (competitors.length) await say(`Using the competitors you named: ${competitors.map((c) => c.name).join(", ")}`);
  if (!competitors.length) {
    await say("Looking for competitors");
    const hits = await webSearch(`${brand.oneLiner || brand.name} competitors alternatives`, 6, { vital: true });
    hits.forEach((h) => sources.push({ title: h.title, url: h.url }));
    const found = await aiJson({
      purpose: "competitor discovery",
      temperature: 0.2,
      schema: competitorsSchema,
      system: "You identify direct competitors of a business. Only name real companies you are confident exist. Prefer ones from the search results.",
      prompt: `Business: ${brand.name}. ${brand.oneLiner}\nProducts: ${brand.products.join(", ")}\nAudience: ${brand.audience}\n\nSearch results:\n${hits.map((h) => `${h.title} (${h.url}): ${h.content}`).join("\n") || "(none)"}\n\nReturn {"competitors": [{"name", "url": its own website, "positioning"}]} with the 5 most direct competitors, fewer if you are not sure of five. Prefer companies of a similar size in the same region over famous giants.`,
    });
    competitors = found.competitors.filter((c) => c.name && c.name.toLowerCase() !== brand.name.toLowerCase()).slice(0, MAX_COMPETITORS);
    await say(competitors.length ? `Found competitors: ${competitors.map((c) => c.name).join(", ")}` : "Could not name any competitors with confidence");
    if (competitors.length) notes.push("Competitors were suggested by the AI. Check them, and edit the list if any are wrong.");
  }

  // A name alone has no address. A search finds it; the check below makes sure it is the right one.
  if (kind === "live") {
    for (const c of competitors) if (!c.url) c.url = (await webSearch(`${c.name} official website ${brand.products[0] ?? ""}`, 1))[0]?.url;
  }
  let inspected: Inspected[] = [];
  if (competitors.length) {
    await say("Opening the competitors' websites");
    inspected = await Promise.all(competitors.map(inspectCompetitor));
    competitors = inspected.map((i) => i.competitor);
    const read = competitors.filter((c) => c.checked);
    await say(`Read ${read.length} of ${competitors.length} competitor websites${read.length ? `: ${read.map((c) => c.name).join(", ")}` : ""}`);
    if (read.length < competitors.length) notes.push(`These websites could not be read, so little is said about them: ${competitors.filter((c) => !c.checked).map((c) => c.name).join(", ")}.`);
  }

  // 2. What customers say, from public discussions and reviews.
  const category = brand.products[0] || brand.oneLiner || brand.name;
  const voiceQueries = [`${category} reddit what people complain about`, `${category} reviews pros and cons`, ...competitors.slice(0, 2).map((c) => `${c.name} reviews complaints`)];
  const voice: SearchHit[] = [];
  if (kind === "live") {
    for (const q of voiceQueries) {
      const hits = await webSearch(q, 4);
      voice.push(...hits);
      await say(`Searched "${q}": ${hits.length} result(s)`);
    }
    voice.forEach((h) => sources.push({ title: h.title, url: h.url }));
  }

  // 3. Competitors' running ads, from Meta's Ad Library when a token is saved.
  const competitorAds: CompetitorAd[] = [];
  const meta = await getMetaConfig();
  if (meta.accessToken) {
    for (const c of competitors.slice(0, 5)) {
      try {
        const ads = await searchAdLibrary(meta, c.name, 10);
        for (const ad of ads) {
          const text = ad.ad_creative_bodies?.[0]?.trim();
          if (!text) continue;
          competitorAds.push({
            competitor: ad.page_name || c.name,
            text: text.slice(0, 600),
            headline: ad.ad_creative_link_titles?.[0],
            startedAt: ad.ad_delivery_start_time,
            daysRunning: daysSince(ad.ad_delivery_start_time),
            platforms: ad.publisher_platforms,
            link: ad.ad_snapshot_url,
            source: "meta_ad_library",
          });
        }
      } catch (err) {
        notes.push(`Meta Ad Library: ${err instanceof MetaError ? err.message : "the search failed"}`);
        break;
      }
    }
    if (competitorAds.length) await say(`Read ${competitorAds.length} running competitor ad(s) from Meta's Ad Library`);
    // Ads that have run longest are usually the ones making money.
    competitorAds.sort((a, b) => (b.daysRunning ?? 0) - (a.daysRunning ?? 0));
    if (!competitorAds.length && !notes.some((n) => n.startsWith("Meta Ad Library"))) notes.push(`Meta's Ad Library returned no ads for these competitors in ${meta.adLibraryCountries.join(", ")}. Its API only lists ordinary ads that ran in the EU.`);
  } else {
    notes.push("Competitor ads were not searched, because no Meta token is saved. You can browse them at facebook.com/ads/library and paste ad text into Remix.");
  }

  // 4. The AI turns all of it into audiences and angles.
  await say("Turning the evidence into audiences, angles and gaps");
  const synthesis = await aiJson({
    purpose: "ad research",
    temperature: 0.5,
    schema: synthesisSchema,
    system:
      `You are a senior performance-marketing strategist. Find audiences and ad angles from real evidence. Paraphrase what customers say; do not quote at length. Never invent statistics. Mark an audience as underserved when competitors' ads do not speak to it.
- A persona is a person in a situation with a trigger moment, not a demographic. Its pains and desires use the words that person would use.
- Objections are the real reasons they would say no: price, effort, trust, "will it work for us".
- An angle is a reason to believe or act that one ad could be built on. A gap is something true about this brand that no competitor is saying; if you are not sure it is true, leave it out.
${HOOK_PLAYBOOK}`,
    prompt: `Brand: ${JSON.stringify({ name: brand.name, oneLiner: brand.oneLiner, products: brand.products, audience: brand.audience, valueProps: brand.valueProps, proofPoints: brand.proofPoints, offers: brand.offers })}

Competitors: ${competitors.map((c) => c.name).join(", ") || "(unknown)"}

What people say online:
${voice.slice(0, 16).map((h) => `- ${h.title}: ${h.content}`).join("\n") || "(no search results)"}

Competitor ads that are running, longest-running first:
${competitorAds.slice(0, 15).map((a) => `- ${a.competitor}, ${a.daysRunning ?? "?"} days: ${a.text.slice(0, 300)}`).join("\n") || "(none found)"}

Return JSON:
{"personas": [{"name": short label, "summary", "pains": [], "desires": [], "objections": [], "hooks": [3 short ad hooks for this audience], "underserved": true|false}] (3 or 4 personas),
 "angles": [{"name", "why"}] (5 to 8 ad angles, such as problem-agitate, comparison, social proof only if the brand has proof, offer, demo, objection handling),
 "gaps": [things competitors' ads do not say that this brand can]}`,
  });

  // 5. Where the brand stands. The audiences above are still worth keeping if this one answer fails.
  await say("Comparing the brand with its competitors: SWOT, marketing and campaigns");
  const a = await analyseMarket({ brand, siteFacts: own.siteFacts ?? "", inspected, voice, ads: competitorAds, ownResults: own.results ?? "none yet" }).catch(async (err) => {
    notes.push(`The market comparison and SWOT could not be finished (${err instanceof Error ? err.message.slice(0, 160) : "unknown error"}). Analyse again, or a goal started after a day does it.`);
    await say("The market comparison did not finish");
    return null;
  });
  if (a) {
    const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
    competitors = competitors.map((c) => {
      const { name: _, ...found } = a.competitors.find((x) => same(x.name, c.name)) ?? { name: "" };
      return { ...c, ...found };
    });
  }

  return {
    full: Boolean(a),
    ...(a ? { market: a.market, swot: a.swot, marketing: a.marketing, campaigns: a.campaigns, position: a.position, buyerQueries: a.buyerQueries, leadQueries: a.leadQueries } : {}),
    competitors,
    personas: synthesis.personas,
    competitorAds: competitorAds.slice(0, 30),
    angles: synthesis.angles,
    gaps: synthesis.gaps,
    sources: sources.filter((s, i, a) => a.findIndex((x) => x.url === s.url) === i).slice(0, 25),
    notes,
    at: new Date().toISOString(),
  };
}
