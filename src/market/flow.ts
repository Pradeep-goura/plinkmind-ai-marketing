// The steps every brand goes through, in the owner's order, and how far each one is. The brand's page shows them.
import type { schema } from "@/db";
import { abOutcome } from "./ab";

type Project = typeof schema.adProjects.$inferSelect;
type Post = Pick<typeof schema.cmoPosts.$inferSelect, "ref" | "title" | "missionId" | "status" | "scheduledAt" | "publishedAt" | "metrics" | "virality" | "channels" | "format">;
type Mission = Pick<typeof schema.cmoMissions.$inferSelect, "id" | "plan">;
type Profile = typeof schema.businessProfiles.$inferSelect | null;
export type StepId = "market" | "competitors" | "swot" | "marketing" | "campaigns" | "website" | "plan" | "calendar" | "virality" | "ab" | "publish" | "report" | "leads";
export type FlowStep = { id: StepId; label: string; state: "done" | "working" | "waiting"; note: string };

export function flowOf(p: Project, profile: Profile, missions: Mission[], posts: Post[], tested: number): FlowStep[] {
  const r = p.research;
  const analysing = ["scanning", "researching"].includes(p.status);
  const plan = missions.find((m) => m.plan)?.plan;
  const rated = posts.filter((x) => x.virality);
  const out = posts.filter((x) => x.publishedAt);
  const dated = posts.filter((x) => x.scheduledAt);
  const tests = missions.map((m) => abOutcome(m.plan, posts.filter((x) => x.missionId === m.id))).filter((t) => t !== null);
  const seen = p.market?.visibility.at(-1);
  const report = p.market?.reports.at(-1);
  const failedAnswers = profile?.seo.answers?.filter((c) => !c.ok).length ?? 0;
  const goal = "Starts when you give the CMO a goal.";
  const step = (id: StepId, label: string, done: unknown, note: string, wait: string, analysis = false): FlowStep => ({ id, label, state: done ? "done" : analysis && analysing ? "working" : "waiting", note: done ? note : analysis && analysing ? "The team is on it." : wait });
  const again = r ? "Run the analysis again to add this." : "Comes with the analysis.";
  return [
    step("market", "Market research", r?.market, `${r?.personas.length ?? 0} audiences`, again, true),
    step("competitors", "Top 5 competitors", r?.full !== undefined && r.competitors.length, `${r?.competitors.length ?? 0} found, ${r?.competitors.filter((c) => c.checked).length ?? 0} websites read`, again, true),
    step("swot", "SWOT analysis", r?.swot, "Strengths, weaknesses, opportunities, threats", again, true),
    step("marketing", "Marketing analysis", r?.marketing, `${r?.marketing?.lacking.length ?? 0} things to fix`, again, true),
    step("campaigns", "Campaign analysis", r?.campaigns, r?.campaigns?.length ? `${r.campaigns.length} campaigns looked at` : "No campaigns were found to look at", again, true),
    step("website", "Website: SEO, AEO, GEO, AIO", profile?.seo.answers, `SEO ${profile?.seo.score}/100, ${failedAnswers} AI search fixes`, again, true),
    step("plan", "Campaign plan", plan, `${plan?.posts.length ?? 0} posts, ${plan?.ads?.length ?? 0} ads`, goal),
    step("calendar", "Content calendar", dated.length, `${dated.length} posts with a date`, goal),
    step("virality", "Virality analysis", rated.length, `${rated.length} posts scored before posting`, goal),
    step("ab", "A/B testing", tests.length || tested > 1, tests.length ? `${tests.length} post test${tests.length > 1 ? "s" : ""}, ${tests.filter((t) => t.winner).length} answered` : `${tested} ads compared`, goal),
    step("publish", "Posting on every platform", out.length, `${out.length} posts out on ${[...new Set(out.flatMap((x) => x.channels))].join(", ")}`, "Posts go out on their date, on the platforms you connected."),
    step("report", "Weekly report", report, "Written every 7 days", "The first one comes a week after the analysis, once there is a goal."),
    step("leads", "Leads, brand position, visibility", r?.position && p.market?.leads, `${p.market?.leads?.items.length ?? 0} leads, ${seen ? `seen in ${seen.seen} of ${seen.asked} searches` : "visibility not measured"}`, again, true),
  ];
}
