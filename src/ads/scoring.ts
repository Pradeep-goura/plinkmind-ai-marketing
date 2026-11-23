// Turns Meta's raw numbers into the metrics people use, and decides which ads are winners or losers.
import type { AdMetrics } from "@/db/schema";
import type { InsightRow } from "./meta";

const num = (v: string | undefined) => (v === undefined ? 0 : Number(v) || 0);
const action = (list: { action_type: string; value: string }[] | undefined, types: string[]) => {
  for (const t of types) {
    const hit = list?.find((a) => a.action_type === t);
    if (hit) return num(hit.value);
  }
  return 0;
};

/** The first conversion type found is used, so the same purchase is never counted twice. */
const CONVERSION_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase", "lead", "complete_registration"];

export function toMetrics(row: InsightRow, now = new Date()): AdMetrics {
  const impressions = num(row.impressions);
  const spend = num(row.spend);
  const linkClicks = row.inline_link_clicks !== undefined ? num(row.inline_link_clicks) : num(row.clicks);
  const conversions = action(row.actions, CONVERSION_TYPES);
  const purchaseValue = action(row.action_values, ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"]);
  const reportedRoas = action(row.purchase_roas, ["omni_purchase", "purchase"]);
  const threeSecondViews = action(row.actions, ["video_view"]);
  const thruplays = action(row.video_thruplay_watched_actions, ["video_view"]);
  const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
  return {
    impressions,
    spend: round(spend, 2),
    clicks: linkClicks,
    ctr: impressions ? round(linkClicks / impressions) : 0,
    cpc: linkClicks ? round(spend / linkClicks, 2) : null,
    conversions,
    cpa: conversions ? round(spend / conversions, 2) : null,
    roas: reportedRoas ? round(reportedRoas, 2) : purchaseValue && spend ? round(purchaseValue / spend, 2) : null,
    // Thumbstop: share of impressions that watched 3 seconds. Hold rate: share of those that watched to ThruPlay.
    thumbstop: threeSecondViews && impressions ? round(threeSecondViews / impressions) : null,
    holdRate: thruplays && threeSecondViews ? round(thruplays / threeSecondViews) : null,
    updatedAt: now.toISOString(),
  };
}

export type Verdict = "winner" | "loser" | "learning";

/**
 * Compares ads that have enough impressions to judge. The measure is ROAS when sales are tracked,
 * then cost per result, then click-through rate. A winner beats the middle ad clearly; a loser trails it clearly.
 */
export function judge(ads: { id: string; metrics: AdMetrics | null }[], minImpressions = 1000): { verdicts: Record<string, Verdict>; measure: string | null } {
  const ready = ads.filter((a) => a.metrics && a.metrics.impressions >= minImpressions);
  const verdicts: Record<string, Verdict> = Object.fromEntries(ads.map((a) => [a.id, "learning" as Verdict]));
  if (ready.length < 2) return { verdicts, measure: null };
  const byRoas = ready.some((a) => (a.metrics!.roas ?? 0) > 0);
  const byCpa = !byRoas && ready.some((a) => a.metrics!.conversions > 0);
  const measure = byRoas ? "ROAS" : byCpa ? "cost per result" : "click-through rate";
  const score = (m: AdMetrics) => (byRoas ? m.roas ?? 0 : byCpa ? (m.cpa ? 1 / m.cpa : 0) : m.ctr);
  const scores = ready.map((a) => score(a.metrics!)).sort((x, y) => x - y);
  const mid = scores.length % 2 ? scores[(scores.length - 1) / 2] : (scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2;
  const best = Math.max(...scores);
  for (const a of ready) {
    const s = score(a.metrics!);
    if (mid > 0 ? s >= mid * 1.25 && s === best : s > 0 && s === best) verdicts[a.id] = "winner";
    else if (mid > 0 && s <= mid * 0.6) verdicts[a.id] = "loser";
  }
  return { verdicts, measure };
}
