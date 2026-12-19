"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarDays, RefreshCw, Sparkles } from "lucide-react";
import { api, useApi } from "@/lib/client";
import { BUSY_STATES } from "@/components/ads-ui";
import { Button, Empty, ErrorBanner, Loading, Notice, Panel, Select } from "@/components/ui";

export const KIND_LABEL: Record<string, string> = { high_intent: "Ready-to-buy people", tripwire: "Free or small first step", reactivation: "Past customers", urgency: "Limited offer", comparison: "Honest comparison", other: "Other" };
export const WEEK_LABEL: Record<string, string> = { planning: "Being planned", awaiting_approval: "Needs your approval", approved: "Approved", done: "Finished", rejected: "Rejected", stopped: "Stopped", pivoted: "Replaced" };
const CLOSED = ["rejected", "stopped", "pivoted"];

export function WeekBadge({ status, missionStatus }: { status: string; missionStatus?: string }) {
  const failed = missionStatus === "failed";
  const tone = failed ? "bg-bad-soft text-bad" : status === "awaiting_approval" ? "bg-warn-soft text-warn" : status === "done" || status === "approved" ? "bg-good-soft text-good" : status === "planning" ? "bg-ultra-soft text-white" : "bg-idle-soft text-idle";
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap ${tone}`}>{failed ? "Stopped with an error" : missionStatus === "paused" ? "Paused" : (WEEK_LABEL[status] ?? status)}</span>;
}

/** One scored idea with the numbers behind the score and the evidence it rests on. */
export function Idea({ idea, action }: { idea: any; action?: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <div className="w-14 shrink-0 text-center">
        <p className="text-[26px] font-light leading-none tabular-nums">{idea.score}</p>
        <p className="text-[11px] text-ink-3 mt-1">of 150</p>
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-[15px]">{idea.title}</p>
        <p className="text-[12px] text-ink-3">{KIND_LABEL[idea.kind] ?? "Other"} · money in about {idea.daysToRevenue} day{idea.daysToRevenue === 1 ? "" : "s"}</p>
        <p className="mt-1 text-ink-2">{idea.summary}</p>
        {idea.offer && <p className="mt-1"><span className="text-ink-3">Offer:</span> {idea.offer}</p>}
        <p className="mt-1.5 text-[12px] text-ink-3">Impact {idea.impact}/10 · Confidence {idea.confidence}/10 · Ease {idea.ease}/10</p>
        {idea.evidence.length > 0 ? (
          <details className="mt-1">
            <summary className="cursor-pointer text-[13px] text-ink-2">Evidence ({idea.evidence.length})</summary>
            <ul className="mt-1 space-y-1 text-[13px] text-ink-2">
              {idea.evidence.map((e: any, i: number) => <li key={i} className="break-words">{e.url ? <a href={e.url} target="_blank" rel="noreferrer" className="underline">{e.title}</a> : <strong>{e.title}</strong>}: {e.detail}</li>)}
            </ul>
          </details>
        ) : <p className="mt-1 text-[13px] text-warn">No evidence found, so its confidence is held at 4 or lower.</p>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}

/** The week at a glance: this week's campaign, the scored ideas and what the team knows about the business. */
export function WeekOverview() {
  const router = useRouter();
  const [brand, setBrand] = useState("");
  const { data, error, loading, reload } = useApi<any>(`/api/cmo/weekly${brand ? `?brand=${brand}` : ""}`, { poll: (d) => (BUSY_STATES.includes(d?.project?.status) ? 3000 : 15000) });
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  async function run(key: string, work: () => Promise<unknown>) {
    setBusy(key);
    setActionError(null);
    try {
      await work();
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const { project, profile, opportunities, campaigns, week, brands } = data;
  const current = campaigns.find((c: any) => c.weekStart === week.weekStart && !CLOSED.includes(c.status));
  const past = campaigns.filter((c: any) => c.id !== current?.id);
  const working = BUSY_STATES.includes(project?.status);
  const start = (opportunityId?: string) =>
    run(opportunityId ?? "start", async () => {
      const c = await api("/api/cmo/weekly", { body: { adProjectId: project?.id ?? null, opportunityId: opportunityId ?? null } });
      router.push(`/cmo/week/${c.id}`);
    });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-[26px] font-light tracking-tight">One strong campaign a week</h2>
          <p className="text-ink-2">The CMO checks the business, scores ideas by how soon they can earn, and brings you one 7-day plan. Nothing is made until you approve it.</p>
        </div>
        {brands.length > 1 && (
          <label className="text-[13px] text-ink-3 flex items-center gap-2">Company
            <Select value={project?.id ?? ""} onChange={(e) => setBrand(e.target.value)} className="!w-auto">
              {brands.map((b: any) => <option key={b.id} value={b.id}>{b.name} ({b.site})</option>)}
            </Select>
          </label>
        )}
      </div>
      <ErrorBanner error={actionError} />
      {project?.status === "failed" && project.error && <Notice tone="warn">{project.error}</Notice>}

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[13px] text-ink-3">Week {week.weekId.split("-W")[1]}, from {new Date(`${week.weekStart}T00:00:00`).toLocaleDateString([], { day: "numeric", month: "long" })}</p>
            {current ? <><p className="mt-1 text-[19px] font-light">{current.goal.replace(/^\d{4}-W\d\d:\s*/, "")}</p><div className="mt-1"><WeekBadge status={current.status} missionStatus={current.missionStatus} /></div></> : <p className="mt-1 text-[19px] font-light">No campaign yet</p>}
          </div>
          {current ? <Link href={`/cmo/week/${current.id}`} className="inline-flex items-center gap-1.5 rounded-full bg-ultra px-5 py-2.5 text-sm font-semibold text-white"><CalendarDays size={16} aria-hidden /> {current.status === "awaiting_approval" ? "Review the plan" : "Open the campaign"}</Link>
            : <Button busy={busy === "start"} disabled={working} onClick={() => start()}><Sparkles size={16} aria-hidden /> Plan this week</Button>}
        </div>
        {project && (
          <label className="mt-4 flex items-start gap-2 border-t border-line pt-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#C8102E]" checked={data.auto} disabled={busy === "auto"} onChange={(e) => run("auto", () => api("/api/cmo/weekly/auto", { body: { adProjectId: project.id, on: e.target.checked } }))} />
            <span>Plan every week by itself on Monday at 9:00<span className="block text-[13px] text-ink-3">The app has to be running. If this week has no campaign yet, it starts within a minute. You still approve every plan.</span></span>
          </label>
        )}
      </Panel>

      <div className="grid xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-5 items-start">
        <Panel title="Ideas that can earn soon" action={project && <Button small variant="secondary" busy={busy === "analyse" || working} onClick={() => run("analyse", () => api("/api/cmo/weekly/analyse", { body: { adProjectId: project.id } }))}><RefreshCw size={14} aria-hidden /> {profile ? "Check again" : "Check the business"}</Button>}>
          {working && <p className="mb-3 text-[13px] text-ink-3">{project.lastLog ?? "Working"}</p>}
          {opportunities.length ? (
            <ul className="space-y-5">
              {opportunities.map((o: any) => <li key={o.id}><Idea idea={o} action={!current && <Button small variant="secondary" busy={busy === o.id} disabled={working} onClick={() => start(o.id)}>Plan the week around this</Button>} /></li>)}
            </ul>
          ) : <Empty title="No ideas yet">Plan this week, or check the business first to see the ideas.</Empty>}
          <p className="mt-4 text-[12px] text-ink-3">Score = impact × confidence × ease ÷ 10, then × 1.5 when money can come within 7 days, × 1.25 within 14, × 0.6 after 30. The ratings are the AI&apos;s estimates, so treat the score as a way to compare ideas and not as a forecast.</p>
        </Panel>
        {profile ? <Business row={profile} /> : <Panel title="What we know about the business"><Empty title="Not checked yet">The first weekly plan also makes the business profile.</Empty></Panel>}
      </div>

      {past.length > 0 && (
        <Panel title="Earlier campaigns" flush>
          <ul className="divide-y divide-line">
            {past.map((c: any) => <li key={c.id}><Link href={`/cmo/week/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 hover:bg-plane-2"><span className="min-w-0">{c.goal}</span><WeekBadge status={c.status} missionStatus={c.missionStatus} /></Link></li>)}
          </ul>
        </Panel>
      )}
    </div>
  );
}

const LEVEL: Record<string, string> = { high: "text-bad", medium: "text-warn", low: "text-ink-3" };

function Business({ row }: { row: any }) {
  const p = row.profile;
  const section = (title: string, body: React.ReactNode) => <div className="border-t border-line pt-3"><h3 className="text-[13px] text-ink-3 mb-1">{title}</h3>{body}</div>;
  return (
    <Panel title="What we know about the business">
      <div className="space-y-3 text-sm">
        <p className="text-[17px] font-light leading-snug">{p.valueProposition}</p>
        {p.positioning && <p className="text-ink-2">{p.positioning}</p>}
        {row.notes.map((n: string) => <Notice key={n} tone="warn">{n}</Notice>)}
        {p.products.length > 0 && section("Products", <ul className="space-y-1">{p.products.map((x: any, i: number) => <li key={i}><strong>{x.name}</strong>{x.price ? `, ${x.price}` : ""}{x.description ? `: ${x.description}` : ""}</li>)}</ul>)}
        {section("Prices on the website", p.pricing.length ? <ul className="space-y-1">{p.pricing.map((x: any, i: number) => <li key={i}><strong>{x.tier}</strong>: {x.price}{x.includes ? ` (${x.includes})` : ""}</li>)}</ul> : <p className="text-ink-2">None shown.</p>)}
        {p.icps.length > 0 && section("Who buys", <div className="space-y-2">{p.icps.map((x: any, i: number) => <details key={i}><summary className="cursor-pointer"><strong>{x.name}</strong>{x.role ? `, ${x.role}` : ""}</summary><div className="mt-1 text-ink-2 space-y-1"><p>Looks for this when: {x.trigger}</p><p>Pains: {x.pains.join("; ")}</p><p>Objections: {x.objections.join("; ")}</p></div></details>)}</div>)}
        {row.funnelGaps.length > 0 && section("Where the website loses people", <ul className="space-y-1.5">{row.funnelGaps.map((g: any, i: number) => <li key={i}>{g.gap} <span className="text-ink-2">{g.fix}</span></li>)}</ul>)}
        {section(`SEO basics: ${row.seo.score} of 100, over ${row.seo.pages.length} page${row.seo.pages.length === 1 ? "" : "s"}`, (
          <details>
            <summary className="cursor-pointer">{row.seo.issues.length ? `${row.seo.issues.length} thing${row.seo.issues.length === 1 ? "" : "s"} to fix` : "No problems found"}</summary>
            <ul className="mt-2 space-y-2">{row.seo.issues.map((s: any, i: number) => <li key={i}><span className={`font-semibold ${LEVEL[s.level]}`}>{s.problem}</span> <span className="text-ink-2">{s.fix}</span><span className="block text-[12px] text-ink-3 break-words">{s.pages.join(", ")}</span></li>)}</ul>
            <p className="mt-2 text-[12px] text-ink-3">Measured from the pages. Google rankings, traffic and page speed are not part of this score.</p>
          </details>
        ))}
        {section("Colours and fonts", <p className="flex flex-wrap items-center gap-2">{[p.palette.primary, p.palette.ink, p.palette.accent].filter(Boolean).map((c: string) => <span key={c} className="inline-flex items-center gap-1.5"><span className="h-4 w-4 rounded border border-line" style={{ background: c }} />{c}</span>)}<span className="text-ink-2">{p.fonts.join(", ")}</span></p>)}
      </div>
    </Panel>
  );
}
