"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Copy, Download, Megaphone, MessageCircle, Pause, PenLine, Play, Send, ShieldCheck, Sparkles, Square, Clapperboard, Palette, LineChart, Compass, Flame, Package, X } from "lucide-react";
import { api, formatDate, useApi } from "@/lib/client";
import { AdBadge, AGENT_NAME, BUSY_STATES } from "@/components/ads-ui";
import { EmberBrands } from "@/components/ember-brands";
import { OwnStrategy } from "@/components/own-strategy";
import { WeekOverview } from "@/components/cmo-week";
import { Button, Empty, ErrorBanner, Loading, Notice, Panel, Select, Tabs, Textarea, useToast } from "@/components/ui";

const AGENTS: { name: string; role: string; icon: typeof Sparkles }[] = [
  { name: "CMO", role: "Decides and leads", icon: Megaphone },
  { name: "Strategist", role: "Plans the goal", icon: Compass },
  { name: "Copywriter", role: "Writes posts", icon: PenLine },
  { name: "Reviewer", role: "Checks quality", icon: ShieldCheck },
  { name: "Designer", role: "Makes pictures", icon: Palette },
  { name: "Reel producer", role: "Makes reels", icon: Clapperboard },
  { name: AGENT_NAME, role: "Makes the ads", icon: Flame },
  { name: "Publisher", role: "Posts on time", icon: Send },
  { name: "Analyst", role: "Learns from results", icon: LineChart },
  { name: "WhatsApp concierge", role: "Talks to you", icon: MessageCircle },
];
const iconFor = (name: string) => AGENTS.find((a) => a.name === name)?.icon ?? Sparkles;

const WORKING = ["planning", "replanning", "producing", "running", "reporting"];
const MISSION_LABEL: Record<string, string> = { planning: "Planning", replanning: "Re-planning", awaiting_plan: "Waiting for your approval", producing: "Producing", running: "Publishing on schedule", reporting: "Writing the report", done: "Done", paused: "Paused", stopped: "Stopped", failed: "Stopped with an error" };
const POST_LABEL: Record<string, string> = { planned: "Planned", drafting: "Being made", awaiting_approval: "Needs your approval", scheduled: "Scheduled", in_buffer: "In Buffer", published: "Posted", sent_manual: "Sent to you", skipped: "Skipped", failed: "Failed" };

function Pill({ text, tone = "idle" }: { text: string; tone?: "idle" | "good" | "warn" | "bad" | "live" }) {
  const cls = { idle: "bg-idle-soft text-idle", good: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", live: "bg-ultra-soft text-ink" }[tone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold ${cls}`}>{tone === "live" && <span className="h-1.5 w-1.5 rounded-full bg-ultra agent-live" />}{text}</span>;
}

const missionTone = (s: string) => (WORKING.includes(s) ? "live" : s === "done" ? "good" : s === "awaiting_plan" ? "warn" : s === "failed" ? "bad" : "idle");
const postTone = (s: string) => (s === "published" || s === "sent_manual" ? "good" : s === "awaiting_approval" ? "warn" : s === "failed" ? "bad" : s === "drafting" ? "live" : "idle");

export default function CmoPage() {
  const { data, error, loading, reload } = useApi<any>("/api/cmo", { poll: (d) => (d?.missions?.some((m: any) => WORKING.includes(m.status)) ? 4000 : 20000) });
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState("goals");
  const [goal, setGoal] = useState("");
  const [brandId, setBrandId] = useState("");
  const [openStrategy, setOpenStrategy] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (!selected && data?.missions?.length) setSelected(data.missions[0].id);
  }, [data, selected]);

  // Old Ads Studio links arrive with ?tab=ads.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (["ads", "week"].includes(q.get("tab") ?? "")) setTab(q.get("tab")!);
    if (q.get("open") === "strategy") setOpenStrategy(true);
    if (q.get("mission")) setSelected(q.get("mission")!);
    // A brand's page links here with its id, so the goal is for that brand.
    if (q.get("brand")) setBrandId(q.get("brand")!);
  }, []);

  async function start(e?: React.FormEvent) {
    e?.preventDefault();
    if (goal.trim().length < 5) return;
    setBusy("start");
    setActionError(null);
    try {
      const m = await api("/api/cmo", { body: { goal, adProjectId: brandId || null } });
      setGoal("");
      setSelected(m.id);
      await reload();
      toast("The CMO is on it");
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const r = data.readiness;
  const brands: any[] = data.brands;
  const chosen = brands.find((b) => b.id === brandId);
  const newest = brands.find((b) => b.ready || BUSY_STATES.includes(b.status));
  const anyWorking = data.missions.some((m: any) => WORKING.includes(m.status));

  return (
    <>
      <header className="mb-6 max-w-3xl">
        <p className="text-[12px] uppercase tracking-[0.14em] text-ink-3">AI CMO · a team of {AGENTS.length} agents</p>
        <h1 className="mt-2 text-[44px] sm:text-[60px] font-light tracking-tight leading-[1.02]">Give a goal.<br /><span className="text-ultra">The team does the rest.</span></h1>
        <p className="mt-3 text-ink-2 text-[17px]">One command is enough. {AGENT_NAME} studies the market, the Strategist writes the full strategy, and the team makes the posts, ads and finished videos, then learns from the results.</p>
      </header>

      <Tabs value={tab} onChange={setTab} tabs={[{ id: "goals", label: "Goals" }, { id: "week", label: "This week" }, { id: "ads", label: "Brands and ads" }]} />
      {tab === "week" && <WeekOverview />}
      {tab === "ads" && <EmberBrands />}
      {tab === "goals" && <>
      <form onSubmit={start} className="rounded-2xl border border-line bg-surface p-3 mb-4 focus-within:border-ultra">
        <label htmlFor="goal" className="sr-only">Goal for the CMO</label>
        <Textarea id="goal" rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); start(); } }} placeholder="Grow Plinkmind's reach on Instagram and LinkedIn this week, and bring visitors to the website" className="border-0 bg-transparent text-[16px] focus:ring-0" />
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="flex flex-wrap gap-1.5">
            {["Grow our reach this week", "Make one reel and 3 ads for our AR training", "Get more website visits from LinkedIn"].map((s) => <button key={s} type="button" onClick={() => setGoal(s)} className="rounded-full border border-line px-2.5 py-1 text-[12px] text-ink-2 hover:border-ultra">{s}</button>)}
          </div>
          <Button type="submit" busy={busy === "start"} disabled={goal.trim().length < 5}><ArrowUp size={16} aria-hidden /> Give to the CMO</Button>
        </div>
        {brands.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[13px] text-ink-3">
            <label htmlFor="goal-brand">For</label>
            <Select id="goal-brand" value={chosen ? brandId : ""} onChange={(e) => setBrandId(e.target.value)} className="!w-auto max-w-full">
              <option value="">Work it out from the goal{newest ? `, or else ${newest.name} (added last)` : ""}</option>
              {brands.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.site})</option>)}
            </Select>
            {chosen && !chosen.own && <span>Finished posts come to you to upload. They never go on your own company's accounts.</span>}
          </div>
        )}
      </form>
      <ErrorBanner error={actionError} />
      {(data.ownWorkspace || brands.length > 0) && <OwnStrategy key={`${chosen ? brandId : ""}:${openStrategy}`} company={chosen ? brandId : ""} startOpen={openStrategy} />}

      <section className="mb-5 grid grid-cols-3 sm:grid-cols-5 xl:grid-cols-10 gap-2" aria-label="The team">
        {AGENTS.map((a) => {
          const Icon = a.icon;
          return (
            <div key={a.name} className="rounded-xl border border-line bg-surface p-2.5 text-center">
              <span className={`mx-auto mb-1.5 flex h-9 w-9 items-center justify-center rounded-full ${anyWorking ? "bg-ultra text-white agent-live" : "bg-plane-2 text-ink-2"}`}><Icon size={17} aria-hidden /></span>
              <p className="text-[12px] font-semibold leading-tight">{a.name}</p>
              <p className="text-[11px] text-ink-3 leading-tight">{a.role}</p>
            </div>
          );
        })}
      </section>

      <Readiness r={r} config={data.config} />

      <div className="grid xl:grid-cols-[300px_minmax(0,1fr)] gap-5 items-start mt-4">
        <Panel title="Goals" flush>
          {!data.missions.length ? <div className="p-4"><Empty title="No goals yet">Give the CMO its first goal above.</Empty></div> : (
            <ul className="divide-y divide-line">
              {data.missions.map((m: any) => (
                <li key={m.id}>
                  <button onClick={() => setSelected(m.id)} className={`w-full text-left px-4 py-3 hover:bg-plane-2 ${selected === m.id ? "bg-ultra-soft" : ""}`}>
                    <p className="font-semibold line-clamp-2">{m.goal}</p>
                    {m.plan?.brand && <p className="text-[12px] text-ink-3">For {m.plan.brand.name}</p>}
                    <div className="mt-1 flex items-center gap-2"><Pill text={MISSION_LABEL[m.status] ?? m.status} tone={missionTone(m.status)} /><span className="text-[12px] text-ink-3">{formatDate(m.createdAt)}</span></div>
                    {m.lastLog && <p className="mt-1 text-[12px] text-ink-3 line-clamp-1">{m.lastLog.agent}: {m.lastLog.text}</p>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {selected ? <Mission id={selected} onChanged={reload} toast={toast} /> : null}
      </div>
      </>}
    </>
  );
}

function Readiness({ r, config }: { r: any; config: any }) {
  const items = [
    ["WhatsApp", r.whatsapp],
    ...(config.channels.includes("instagram") ? [["Instagram", config.publishMode === "auto" ? r.instagram : null]] : []),
    ...(config.channels.includes("linkedin") ? [["LinkedIn", config.publishMode === "auto" ? r.linkedin : null]] : []),
    ["Pictures", r.images],
  ] as [string, string | null][];
  return (
    <div className="rounded-2xl border border-line bg-surface p-3 text-[13px] flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="text-ink-3">Mode: <strong className="text-ink">{config.autonomy === "full" ? "fully automatic" : config.autonomy === "approve_each" ? "you approve each post" : "you approve the plan"}</strong>, posts {config.publishMode === "auto" ? <strong className="text-ink">go out by themselves</strong> : <strong className="text-ink">come to you on WhatsApp</strong>}.</span>
      {items.map(([name, problem]) => <span key={name} className="inline-flex items-center gap-1.5" title={problem ?? "Ready"}>{problem ? <X size={14} className="text-warn" aria-hidden /> : <Check size={14} className="text-good" aria-hidden />}{name}</span>)}
      <Link href="/settings" className="ml-auto underline text-ink-2">Change in Settings</Link>
    </div>
  );
}

const time = (iso: string) => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Mission({ id, onChanged, toast }: { id: string; onChanged: () => void; toast: (s: string) => void }) {
  const { data, error, loading, reload } = useApi<any>(`/api/cmo/${id}`, { poll: (d) => (d && WORKING.includes(d.mission.status) ? 3000 : 15000) });
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [feedback, setFeedback] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const logLength = data?.mission?.log?.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [logLength]);

  async function act(key: string, path: string, body: object = {}, done?: string) {
    setBusy(key);
    setActionError(null);
    try {
      await api(path, { body });
      await reload();
      onChanged();
      if (done) toast(done);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const { mission: m, posts, requests, ads } = data;
  const finished = [...posts, ...ads].filter((x: any) => x.resourceId).length;
  const working = WORKING.includes(m.status);
  const p = m.plan;

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Pill text={MISSION_LABEL[m.status] ?? m.status} tone={missionTone(m.status)} />
          <h2 className="mt-2 text-[26px] font-light tracking-tight">{m.goal}</h2>
          {m.source === "whatsapp" && <p className="text-[12px] text-ink-3">Started from WhatsApp</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {finished > 0 && <a href={`/api/cmo/${id}/export`} className="inline-flex items-center gap-1.5 rounded-full bg-ultra px-3 py-1 text-[13px] font-semibold text-white"><Package size={14} aria-hidden /> Download everything ({finished})</a>}
          {working && <Button small variant="secondary" busy={busy === "pause"} onClick={() => act("pause", `/api/cmo/${id}/pause`)}><Pause size={14} aria-hidden /> Pause</Button>}
          {(m.status === "paused" || m.status === "failed") && <Button small busy={busy === "resume"} onClick={() => act("resume", `/api/cmo/${id}/resume`)}><Play size={14} aria-hidden /> Resume</Button>}
          {m.status === "done" && posts.some((x: any) => x.status === "failed" && !x.resourceId) && <Button small busy={busy === "resume"} onClick={() => act("resume", `/api/cmo/${id}/resume`)}><Play size={14} aria-hidden /> Make the failed posts again</Button>}
          {!["done", "stopped"].includes(m.status) && <Button small variant="ghost" onClick={() => confirm("Stop this goal? Posts that went out stay up.") && act("stop", `/api/cmo/${id}/stop`)}><Square size={14} aria-hidden /> Stop</Button>}
        </div>
      </div>
      <ErrorBanner error={actionError} />
      {m.error && (m.status === "failed" ? <ErrorBanner error={m.error} /> : <Notice tone="warn">{m.error}</Notice>)}

      {m.status === "awaiting_plan" && (
        <div className="rounded-2xl border border-warn/50 bg-warn-soft p-4">
          <p className="font-semibold">The plan is waiting for your approval</p>
          <p className="text-sm text-ink-2 mt-1">Approve it here or on WhatsApp. Then the team produces and posts everything by itself.</p>
          <div className="mt-3 flex flex-wrap gap-2 items-end">
            <Button busy={busy === "approve"} onClick={() => act("approve", `/api/cmo/${id}/approve-plan`, {}, "Plan approved. The team is producing it.")}><Check size={15} aria-hidden /> Approve plan</Button>
            <Textarea rows={1} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Or say what to change" className="flex-1 min-w-[200px]" />
            <Button variant="secondary" disabled={feedback.trim().length < 3} busy={busy === "change"} onClick={() => act("change", `/api/cmo/${id}/change-plan`, { feedback }, "The Strategist is reworking the plan").then(() => setFeedback(""))}>Change it</Button>
          </div>
        </div>
      )}

      <div className="grid 2xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          {p && (
            <Panel title={p.strategy ? "The strategy" : "The plan"}>
              <p className="text-ink-2">{p.summary}</p>
              <dl className="mt-3 grid sm:grid-cols-2 gap-3 text-sm">
                <div><dt className="text-ink-3">Objective</dt><dd>{p.objective}</dd></div>
                <div><dt className="text-ink-3">Audience</dt><dd>{p.audience}</dd></div>
                <div><dt className="text-ink-3">Content pillars</dt><dd>{p.pillars.join(" · ")}</dd></div>
                <div><dt className="text-ink-3">KPIs</dt><dd>{p.kpis.join(" · ")}</dd></div>
              </dl>
              {p.strategy && <Strategy s={p.strategy} />}
              {m.report && <div className="mt-4 rounded-xl border border-good/40 bg-good-soft p-3 text-sm whitespace-pre-line"><strong>Report:</strong> {m.report}</div>}
            </Panel>
          )}
          {requests.filter((q: any) => q.status === "open").map((q: any) => (
            <Notice key={q.id}><strong>The CMO asked you for:</strong> {q.question.split("\n").join(" · ")}. Send photos or files to the WhatsApp bot, or <Link className="underline" href="/resources">upload them to the library</Link> as company files.</Notice>
          ))}
          {posts.length > 0 ? (
            <div className="grid sm:grid-cols-2 gap-4">{posts.map((post: any) => <PostCard key={post.id} post={post} busy={busy} act={act} />)}</div>
          ) : !working || p ? null : <Loading label="Studying the brand and writing the strategy" />}
          {(ads.length > 0 || p?.ads?.length > 0) && (
            <section aria-label="Ads">
              <h3 className="mb-1 text-[20px] font-light tracking-tight">Ads by {AGENT_NAME}</h3>
              <p className="mb-3 text-[13px] text-ink-3">Finished ads are ready to download. They only run on Meta when you confirm a budget{ads[0] && <> on the <Link className="underline" href={`/ads/${ads[0].projectId}`}>Launch tab</Link></>}.</p>
              {ads.length > 0 ? <div className="grid sm:grid-cols-2 gap-4">{ads.map((ad: any) => <MissionAd key={ad.id} ad={ad} working={working} />)}</div>
                : <ul className="space-y-1 text-sm text-ink-2">{p.ads.map((a: any) => <li key={a.ref}>{a.ref} · {AD_FORMAT[a.format]}: {a.hook}</li>)}</ul>}
            </section>
          )}
        </div>

        <section className="rounded-2xl border border-line bg-surface flex flex-col max-h-[calc(100dvh-120px)] 2xl:sticky 2xl:top-5" aria-label="Team conversation">
          <header className="border-b border-line px-4 py-3 flex items-center justify-between"><p className="font-semibold">Team room</p>{working && <Pill text="Working" tone="live" />}</header>
          <ol className="flex-1 overflow-y-auto px-4 py-3 space-y-3" aria-live="polite">
            {m.log.map((e: any, i: number) => {
              const Icon = iconFor(e.agent);
              const human = e.kind === "human";
              return (
                <li key={i} className="feed-in flex gap-2.5">
                  <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${e.kind === "error" ? "bg-bad-soft text-bad" : human ? "bg-plane-2 text-ink" : "bg-ultra-soft text-ink"}`}><Icon size={14} aria-hidden /></span>
                  <div className="min-w-0">
                    <p className="text-[12px] text-ink-3"><strong className="text-ink">{e.agent}</strong>{e.to ? ` → ${e.to}` : ""} · {time(e.at)}</p>
                    <p className={`text-[14px] whitespace-pre-line ${e.kind === "error" ? "text-bad" : e.kind === "done" ? "text-ink" : "text-ink-2"}`}>{e.text}</p>
                  </div>
                </li>
              );
            })}
            {working && <li className="flex items-center gap-2 text-[13px] text-ink-3"><span className="flex gap-1">{[0, 1, 2].map((d) => <span key={d} className="h-1.5 w-1.5 rounded-full bg-ultra animate-pulse" style={{ animationDelay: `${d * 0.2}s` }} />)}</span> The team is working</li>}
            <div ref={end} />
          </ol>
        </section>
      </div>
    </div>
  );
}

const AD_FORMAT: Record<string, string> = { static: "Picture ad", meme: "Meme ad", video: "Video ad" };

function MissionAd({ ad, working }: { ad: any; working: boolean }) {
  return (
    <article className="rounded-2xl border border-line bg-surface overflow-hidden flex flex-col">
      <div className={`relative bg-black flex items-center justify-center ${ad.format === "video" ? "aspect-[9/16] max-h-[420px]" : "aspect-[4/5]"}`}>
        {ad.resourceId ? (ad.format === "video" ? <video src={`/api/resources/${ad.resourceId}/file`} controls muted playsInline className="h-full w-full object-contain" /> : <img src={`/api/resources/${ad.resourceId}/file`} alt={ad.hook} className="h-full w-full object-contain" />)
          : <p className="p-4 text-center text-sm text-ink-3">{ad.error ? "This one could not be finished." : working ? `${AGENT_NAME} is filming this one…` : "Not finished."}</p>}
        <div className="absolute left-2 top-2 flex gap-1"><AdBadge state={ad.status} /><Pill text={AD_FORMAT[ad.format] ?? "Ad"} /></div>
      </div>
      <div className="p-3.5 text-sm space-y-2 flex-1 flex flex-col">
        <p className="text-[12px] text-ink-3">{[ad.persona, ad.angle].filter(Boolean).join(" · ")}</p>
        <p className="whitespace-pre-line text-ink-2">{ad.primaryText}</p>
        <p className="font-semibold">{ad.headline}</p>
        {ad.error && <p className="text-[13px] text-bad">{ad.error}</p>}
        <div className="flex flex-wrap gap-1.5 pt-2 mt-auto border-t border-line">
          {ad.resourceId && <a href={`/api/resources/${ad.resourceId}/file`} download className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-ink-2 hover:bg-plane-2"><Download size={14} aria-hidden /> Download</a>}
          <Link href={`/ads/${ad.projectId}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-ink-2 hover:bg-plane-2">Edit or launch</Link>
        </div>
      </div>
    </article>
  );
}

function Strategy({ s }: { s: any }) {
  const block = (title: string, body: React.ReactNode) => <div><h4 className="text-[13px] text-ink-3">{title}</h4><div className="mt-0.5">{body}</div></div>;
  const items = (list: string[]) => <ul className="list-disc pl-5 space-y-0.5">{list.map((x, i) => <li key={i}>{x}</li>)}</ul>;
  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4 text-sm">
      {s.bigIdea && <p className="text-[20px] font-light leading-snug">{s.bigIdea}</p>}
      <div className="grid sm:grid-cols-2 gap-4">
        {s.diagnosis && block("What we are solving", s.diagnosis)}
        {s.positioning && block("Positioning", s.positioning)}
      </div>
      <details>
        <summary className="cursor-pointer font-semibold">Full strategy</summary>
        <div className="mt-3 grid sm:grid-cols-2 gap-4">
          {s.audiences?.length > 0 && block("Audiences", <ul className="space-y-1.5">{s.audiences.map((a: any, i: number) => <li key={i}><strong>{a.name}</strong>: {a.pain} <span className="text-ink-2">{a.message}</span></li>)}</ul>)}
          {s.keyMessages?.length > 0 && block("Key messages", items(s.keyMessages))}
          {s.funnel?.length > 0 && block("Funnel", <ul className="space-y-1.5">{s.funnel.map((f: any, i: number) => <li key={i}><strong>{f.stage}</strong>: {f.goal} <span className="text-ink-2">{f.content}</span></li>)}</ul>)}
          {s.competitorGaps?.length > 0 && block("What competitors leave open", items(s.competitorGaps))}
          {s.roadmap?.length > 0 && block("Next weeks", <ul className="space-y-1.5">{s.roadmap.map((r: any, i: number) => <li key={i}><strong>{r.when}</strong>: {r.focus}</li>)}</ul>)}
          {s.experiments?.length > 0 && block("Experiments", items(s.experiments))}
          {s.budgetAdvice && block("Budget advice (nothing is spent)", s.budgetAdvice)}
        </div>
      </details>
    </div>
  );
}

const FORMAT_LABEL: Record<string, string> = { reel: "Reel", image: "Post", story: "Story", carousel: "Carousel", article: "Article" };

function PostCard({ post, busy, act }: { post: any; busy: string | null; act: (key: string, path: string, body?: object, done?: string) => Promise<void> }) {
  const [copied, setCopied] = useState(false);
  const caption = `${post.caption}\n\n${post.hashtags.slice(0, 5).map((h: string) => `#${h}`).join(" ")}`.trim();
  const isVideo = post.format === "reel";
  const out = ["published", "sent_manual"].includes(post.status);
  const slides: string[] = post.format === "carousel" && post.resourceId ? [post.resourceId, ...(post.extraResourceIds ?? [])] : [];
  const [slide, setSlide] = useState(0);
  const shown = slides.length ? slides[slide % slides.length] : post.resourceId;
  const frame = isVideo || post.format === "story" ? "aspect-[9/16] max-h-[420px]" : post.format === "article" ? "aspect-[1000/420]" : "aspect-[4/5]";
  const links = [
    post.results?.instagram?.permalink && { href: post.results.instagram.permalink, label: "View on Instagram" },
    post.results?.blog?.url && { href: post.results.blog.url, label: "Read on the blog" },
    post.results?.devto?.url && { href: post.results.devto.url, label: "Read on dev.to" },
  ].filter(Boolean) as { href: string; label: string }[];
  return (
    <article className="rounded-2xl border border-line bg-surface overflow-hidden flex flex-col">
      <div className={`relative bg-black ${frame} flex items-center justify-center`}>
        {shown ? (isVideo ? <video src={`/api/resources/${shown}/file`} controls muted playsInline className="h-full w-full object-contain" /> : <img src={`/api/resources/${shown}/file`} alt={post.title} className="h-full w-full object-contain" />) : <p className="p-4 text-center text-sm text-ink-3">{post.status === "drafting" ? "The team is making this one…" : "Not made yet."}</p>}
        <div className="absolute left-2 top-2 flex gap-1"><Pill text={POST_LABEL[post.status] ?? post.status} tone={postTone(post.status)} /><Pill text={`${post.ref} · ${FORMAT_LABEL[post.format] ?? "Post"}`} /></div>
        {slides.length > 1 && (
          <div className="absolute bottom-2 inset-x-0 flex justify-center gap-1.5">
            {slides.map((id, i) => <button key={id} type="button" aria-label={`Slide ${i + 1}`} aria-current={i === slide % slides.length} onClick={() => setSlide(i)} className={`h-2.5 w-2.5 rounded-full ${i === slide % slides.length ? "bg-white" : "bg-white/40"}`} />)}
          </div>
        )}
      </div>
      <div className="p-3.5 text-sm space-y-2 flex-1 flex flex-col">
        <p className="font-semibold">{post.title}</p>
        <p className="text-[12px] text-ink-3">{post.channels.join(" + ")}{post.scheduledAt ? ` · ${new Date(post.scheduledAt).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}{post.revisions ? ` · reviewed, rewritten ${post.revisions}×` : ""}</p>
        {post.article && (
          <details className="rounded-lg bg-plane-2 px-3 py-2">
            <summary className="cursor-pointer font-semibold text-[13px]">Article: {post.article.title} ({post.article.body.split(/\s+/).length} words)</summary>
            <p className="mt-1 text-[12px] text-ink-3">{post.article.description}</p>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-[12px] text-ink-2 font-sans">{post.article.body}</pre>
          </details>
        )}
        {post.caption && <p className="whitespace-pre-line text-ink-2 line-clamp-6">{caption}</p>}
        {links.map((l) => <a key={l.href} className="text-ultra underline text-[13px] block" href={l.href} target="_blank" rel="noreferrer">{l.label}</a>)}
        {post.metrics && <p className="text-[12px] text-ink-3">{["reach", "likes", "comments", "saved", "shares", "views"].filter((k) => post.metrics[k] != null).map((k) => `${post.metrics[k]} ${k}`).join(" · ") || "No results yet"}</p>}
        {post.virality && !post.metrics && <p className="text-[12px] text-ink-3">Viral potential {post.virality.score}/10: {post.virality.why}</p>}
        {post.error && <p className="text-[13px] text-bad whitespace-pre-line">{post.error}</p>}
        <div className="flex flex-wrap gap-1.5 pt-2 mt-auto border-t border-line">
          {post.status === "awaiting_approval" && <Button small busy={busy === `ok-${post.id}`} onClick={() => act(`ok-${post.id}`, `/api/cmo/posts/${post.id}/approve`, {}, "Approved")}><Check size={14} aria-hidden /> Approve</Button>}
          {["awaiting_approval", "scheduled", "in_buffer", "planned"].includes(post.status) && <Button small variant="ghost" onClick={() => act(`skip-${post.id}`, `/api/cmo/posts/${post.id}/skip`)}>Skip</Button>}
          {post.resourceId && <a href={`/api/resources/${post.resourceId}/file`} download className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-ink-2 hover:bg-plane-2"><Download size={14} aria-hidden /> Download</a>}
          {post.caption && <Button small variant="ghost" onClick={async () => { await navigator.clipboard.writeText(caption).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? "Copied" : "Copy caption"}</Button>}
          {post.resourceId && !out && ["scheduled", "awaiting_approval", "failed"].includes(post.status) && <Button small variant="secondary" busy={busy === `pub-${post.id}`} onClick={() => confirm("Post this to its channels now?") && act(`pub-${post.id}`, `/api/cmo/posts/${post.id}/publish-now`, {}, "Posting now")}><Send size={14} aria-hidden /> Post now</Button>}
          {post.resourceId && !out && <Button small variant="ghost" onClick={() => act(`mark-${post.id}`, `/api/cmo/posts/${post.id}/mark-posted`, {}, "Marked as posted")}>I posted it</Button>}
        </div>
      </div>
    </article>
  );
}
