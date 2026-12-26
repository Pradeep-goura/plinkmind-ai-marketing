// The A/B test inside a plan: two posts of the same kind that differ in one thing. Social networks do not split an
// audience in half for ordinary posts, so the outcome is a hint for the next plan and is always worded as one.
import type { CmoPlan, CmoPostMetrics } from "@/db/schema";

const MIN_REACH = 200;
const CLEAR = 1.25;

/** Keeps the test only when it has exactly one A and one B of the same format. */
export function tidyTest<P extends { format: string; test?: "A" | "B" }>(posts: P[], test: CmoPlan["abTest"]): { posts: P[]; abTest: CmoPlan["abTest"] } {
  const [a, b] = (["A", "B"] as const).map((v) => posts.filter((p) => p.test === v));
  if (test?.question && a.length === 1 && b.length === 1 && a[0].format === b[0].format) return { posts, abTest: test };
  return { posts: posts.map(({ test: _, ...p }) => p as P), abTest: null };
}

type Result = { ref: string; title: string; metrics: CmoPostMetrics | null };
const rate = (m: CmoPostMetrics) => ((m.likes ?? 0) + (m.comments ?? 0) + (m.saved ?? 0) + (m.shares ?? 0)) / (m.reach || 1);

export function abOutcome(plan: CmoPlan | null | undefined, posts: Result[]): { winner: "A" | "B" | null; text: string } | null {
  if (!plan?.abTest) return null;
  const find = (v: "A" | "B") => posts.find((x) => x.ref === plan.posts.find((p) => p.test === v)?.ref);
  const [a, b] = [find("A"), find("B")];
  const q = plan.abTest.question;
  if (!a?.metrics?.reach || !b?.metrics?.reach) return { winner: null, text: `${q} No answer yet: both posts need results from Instagram.` };
  if (a.metrics.reach < MIN_REACH || b.metrics.reach < MIN_REACH) return { winner: null, text: `${q} Too few people saw the posts to tell.` };
  const [ra, rb] = [rate(a.metrics), rate(b.metrics)];
  const [hi, lo] = [Math.max(ra, rb), Math.min(ra, rb)];
  if (hi === 0 || hi < lo * CLEAR) return { winner: null, text: `${q} No clear difference.` };
  const winner = ra > rb ? "A" : "B";
  return { winner, text: `${q} "${(winner === "A" ? a : b).title}" did better (${(hi * 100).toFixed(1)}% reacted, against ${(lo * 100).toFixed(1)}%). One test is a hint, not proof.` };
}
