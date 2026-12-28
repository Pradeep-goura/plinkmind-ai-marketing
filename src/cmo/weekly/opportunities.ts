// Finds 3 to 5 ways to earn money soon and scores them. The AI suggests the ideas and rates them from 1 to 10;
// the app works out the score, and an idea without evidence cannot have high confidence.
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { AdResearch, BrandProfile, Evidence, OpportunityKind } from "@/db/schema";
import { aiJson, asList, asText } from "@/ads/ai";
import { strategyCompany, strategyText } from "@/cmo/strategy";
import { webSearch } from "@/market/search";
import { any } from "./shape";
import { describeFunnel, type ProfileRow, type Tell } from "./profile";

export type Opportunity = typeof schema.opportunities.$inferSelect;

const FRESH_DAYS = 14;
export const NO_EVIDENCE_CONFIDENCE = 4;

/** Money that comes sooner counts for more. */
export const speedFactor = (days: number) => (days <= 7 ? 1.5 : days <= 14 ? 1.25 : days <= 30 ? 1 : 0.6);

/** Impact × Confidence × Ease ÷ 10 × speed. The highest possible score is 150. */
export const scoreOf = (o: { impact: number; confidence: number; ease: number; daysToRevenue: number }) =>
  Math.round(((o.impact * o.confidence * o.ease) / 10) * speedFactor(o.daysToRevenue) * 10) / 10;

const rating = any().transform((v) => {
  const n = Math.round(Number(asText(v).match(/\d+(\.\d+)?/)?.[0] ?? 5));
  return Math.min(10, Math.max(1, n));
});
const days = any().transform((v) => {
  const n = Math.round(Number(asText(v).match(/\d+/)?.[0] ?? 30));
  return Math.min(365, Math.max(1, n));
});
const kindOf = (v: unknown): OpportunityKind => {
  const s = asText(v).toLowerCase();
  if (/intent/.test(s)) return "high_intent";
  if (/trip|magnet|lead/.test(s)) return "tripwire";
  if (/reactivat|dormant|past|win.?back/.test(s)) return "reactivation";
  if (/urgen|micro/.test(s)) return "urgency";
  if (/compar|takedown|versus|alternative/.test(s)) return "comparison";
  return "other";
};

const ideasSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: z.unknown().transform((v) => asText(v).slice(0, 120)),
        kind: any().transform(kindOf),
        summary: any().transform(asText),
        offer: any().transform(asText),
        audience: any().transform(asText),
        impact: rating,
        confidence: rating,
        ease: rating,
        daysToRevenue: days,
        evidence: any().transform((v) => asList(v).flatMap((x) => x.toUpperCase().match(/E\d+/g) ?? [])),
      }),
    )
    .min(1)
    .max(10)
    .transform((list) => list.filter((i) => i.title)),
});

/** Facts an idea may point to: what was measured on the website, live search results and competitors' running ads. */
async function gatherEvidence(brand: BrandProfile, profile: ProfileRow, research: AdResearch | null): Promise<Evidence[]> {
  const site = brand.url;
  const out: Evidence[] = [{ title: "How visitors can buy or get in touch", url: site, detail: describeFunnel(profile.funnel) }];
  if (profile.profile.pricing.length) out.push({ title: "Prices on the website", url: site, detail: profile.profile.pricing.map((p) => `${p.tier}: ${p.price}`).join("; ") });
  if (brand.offers.length) out.push({ title: "Offers on the website", url: site, detail: brand.offers.join("; ") });
  if (brand.proofPoints.length) out.push({ title: "Proof on the website", url: site, detail: brand.proofPoints.join("; ") });
  const seo = profile.seo.issues.filter((i) => i.level !== "low");
  if (seo.length) out.push({ title: "SEO problems measured", url: site, detail: seo.map((i) => `${i.problem} (${i.pages.slice(0, 3).join(", ")})`).join("; ") });
  for (const a of (research?.competitorAds ?? []).filter((x) => (x.daysRunning ?? 0) >= 14).slice(0, 4)) {
    out.push({ title: `${a.competitor} has run this ad for ${a.daysRunning} days`, detail: a.text.slice(0, 250) });
  }
  const product = profile.profile.products[0]?.name || brand.products[0] || brand.oneLiner;
  const rival = research?.competitors[0]?.name;
  const searches = [`${product} price cost which one to choose`, rival ? `${rival} alternative problems reviews` : `${product} problems reviews`];
  const hits = (await Promise.all(searches.map((q) => webSearch(q, 4)))).flat();
  for (const h of hits.filter((x, i, all) => x.url && all.findIndex((y) => y.url === x.url) === i).slice(0, 7)) out.push({ title: h.title.slice(0, 140), url: h.url, detail: h.content.slice(0, 350) });
  return out;
}

export async function findOpportunities(adProjectId: string, brand: BrandProfile, research: AdResearch | null, profile: ProfileRow, tell: Tell): Promise<Opportunity[]> {
  const db = await getDb();
  await tell("Looking for ways to earn money soon, and for proof that they can work.");
  const evidence = await gatherEvidence(brand, profile, research);
  const past = await db.select().from(schema.opportunities).where(and(eq(schema.opportunities.adProjectId, adProjectId), inArray(schema.opportunities.status, ["used", "rejected"]))).orderBy(desc(schema.opportunities.createdAt)).limit(12);
  const p = profile.profile;
  const strategy = await strategyText(await strategyCompany(adProjectId));
  const { ideas } = await aiJson({
    purpose: "quick cash ideas",
    temperature: 0.6,
    schema: ideasSchema,
    system: `You are a growth analyst who finds quick revenue for a small company with no marketing budget. Suggest exactly 5 different ideas that organic posts and the existing website can carry out within one week.
Kinds:
- "high_intent": reach people who are already looking to buy, with hooks about price, choice, timing or "near me".
- "tripwire": a free checklist, audit, demo or a small paid first step that leads to the main offer.
- "reactivation": wake up past customers, leads or followers. If nothing shows that such a list exists, say so and lower the confidence.
- "urgency": a small offer with a real limit, such as the number of places or a date the owner can honour. Never fake scarcity.
- "comparison": an honest comparison with a named alternative or the old way of doing it. Only use facts from the evidence.
Rate each idea from 1 to 10, and use the whole range:
- "impact": money it could bring this company, compared with the other ideas.
- "confidence": how well the evidence supports it.
- "ease": 10 means the website and posts are enough today, 1 means new products or pages are needed.
- "daysToRevenue": realistic days until the first payment, given how long this kind of purchase takes.
"evidence" lists only the ids (such as "E2") that support the idea. Leave it empty when none does. Never invent numbers, customers or results. "offer" is a proposal the owner has to agree to, so never present it as already decided.`,
    prompt: `Company: ${brand.name}. ${p.valueProposition || brand.oneLiner}
Positioning: ${p.positioning}
Products: ${JSON.stringify(p.products)}
Customers: ${JSON.stringify(p.icps)}
${strategy ? `${strategy}\n` : ""}Where the website loses people: ${JSON.stringify(profile.funnelGaps)}
${research ? `What competitors do not say (an opinion, not evidence): ${research.gaps.join("; ")}` : ""}
${past.length ? `Already tried or turned down, so suggest something else:\n${past.map((o) => `- ${o.title} (${o.status === "rejected" ? "the owner said no" : "used"})`).join("\n")}` : ""}

Evidence:
${evidence.map((e, i) => `E${i + 1}. ${e.title}: ${e.detail}`).join("\n")}

Return JSON: {"ideas": [{"title", "kind", "summary": what we do and why it brings money soon, "offer", "audience", "impact", "confidence", "ease", "daysToRevenue", "evidence": ["E1"]}]}`,
  });

  const scored = ideas.map((i) => {
    const proof = [...new Set(i.evidence)].map((id) => evidence[Number(id.slice(1)) - 1]).filter(Boolean).slice(0, 4);
    const confidence = proof.length ? i.confidence : Math.min(i.confidence, NO_EVIDENCE_CONFIDENCE);
    return { ...i, adProjectId, evidence: proof, confidence, score: scoreOf({ ...i, confidence }) };
  });
  const best = scored.sort((a, b) => b.score - a.score).slice(0, 5);
  const saved = await db.transaction(async (tx) => {
    await tx.update(schema.opportunities).set({ status: "old" }).where(and(eq(schema.opportunities.adProjectId, adProjectId), eq(schema.opportunities.status, "open")));
    return tx.insert(schema.opportunities).values(best).returning();
  });
  saved.sort((a, b) => b.score - a.score);
  await tell(`${saved.length} ideas scored. The strongest: ${saved[0].title} (${saved[0].score}).`, "done");
  return saved;
}

export async function openOpportunities(adProjectId: string): Promise<Opportunity[]> {
  const db = await getDb();
  return db.select().from(schema.opportunities).where(and(eq(schema.opportunities.adProjectId, adProjectId), eq(schema.opportunities.status, "open"))).orderBy(desc(schema.opportunities.score));
}

/** Ideas from the last two weeks that are still open, or a new list. */
export async function ensureOpportunities(adProjectId: string, brand: BrandProfile, research: AdResearch | null, profile: ProfileRow, tell: Tell) {
  const open = await openOpportunities(adProjectId);
  if (open.length && Date.now() - open[0].createdAt.getTime() < FRESH_DAYS * 86400000) return open;
  return findOpportunities(adProjectId, brand, research, profile, tell);
}
