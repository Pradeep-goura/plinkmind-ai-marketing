"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, ExternalLink, Package, Pause, Play, RefreshCw, Shuffle, Sparkles, Trash2, UserRound, X } from "lucide-react";
import { STOP_AT, stopCheck } from "@/ads/scoring";
import { api, formatDate, formatNumber, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, Notice, Panel, Select, Tabs, Textarea, useToast } from "@/components/ui";
import { AdBadge, AGENT_NAME, BUSY_STATES } from "@/components/ads-ui";
import { FlowTab } from "@/components/market-flow";
import { InstagramTab } from "@/components/instagram-style";
import { AgentAvatar, AgentConsole, StageTracker, stageDone } from "@/components/agent-console";

const CTAS = ["LEARN_MORE", "SHOP_NOW", "SIGN_UP", "CONTACT_US", "DOWNLOAD", "GET_QUOTE", "SUBSCRIBE", "BOOK_NOW", "GET_OFFER", "ORDER_NOW", "WATCH_MORE", "APPLY_NOW"];
const ctaLabel = (c: string) => c.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase());
const pct = (n: number | null | undefined) => (n == null ? "–" : `${(n * 100).toFixed(2)}%`);
const money = (n: number | null | undefined) => (n == null ? "–" : formatNumber(n));
const chips = (items: string[] = []) => <div className="flex flex-wrap gap-1.5">{items.map((t, i) => <span key={i} className="rounded-full border border-line px-2.5 py-0.5 text-[13px]">{t}</span>)}</div>;
const bullets = (items: string[] = []) => (items.length ? <ul className="list-disc pl-5 space-y-0.5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-ink-3">None found.</p>);
const FORMAT_LABEL: Record<string, string> = { static: "Static", meme: "Meme", video: "Video", creator_video: "AI creator video", creator_photo: "AI creator photo" };
const isVideo = (f: string) => f === "video" || f === "creator_video";

/** Suggestions for the command box, based on what the agent has done so far. */
function suggestionsFor(p: any, ads: any[]) {
  if (!p.brand) return ["Read the website again"];
  const out: string[] = [];
  if (!p.research) out.push("Research my competitors");
  const aud = p.research?.personas?.[0]?.name;
  out.push(aud ? `Make 6 ads for ${aud}` : "Make 6 ads");
  out.push("Make 4 memes");
  if (!p.creators?.length) out.push("Create 2 AI creators");
  else out.push(`Make 2 creator videos with ${p.creators[0].name}`);
  if (ads.some((a: any) => a.metaAdId)) out.push("Check results");
  return out.slice(0, 4);
}

export default function AdsProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { data, error, loading, reload } = useApi<any>(`/api/ads/${id}`, { poll: (d) => (d && (BUSY_STATES.includes(d.project.status) || d.ads.some((a: any) => a.status === "launching")) ? 2000 : false) });
  const [tab, setTab] = useState("flow");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [preset, setPreset] = useState<{ creatorId?: string } | null>(null);
  const { toast, toastNode } = useToast();

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await reload();
      if (done) toast(done);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  // Open the tab for the next step the first time the page loads.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!data || opened) return;
    setOpened(true);
    const asked = new URLSearchParams(window.location.search).get("tab");
    if (asked) setTab(asked);
    else if (data.ads.some((a: any) => a.metaAdId)) setTab("launch");
    else if (data.ads.length) setTab("ads");
    else setTab("flow");
  }, [data, opened]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const { project: p, ads, setup } = data;
  const working = BUSY_STATES.includes(p.status) || ads.some((a: any) => a.status === "launching");
  const props = { p, busy, working, run, id };

  return (
    <>
      {toastNode}
      <header className="mb-5">
        <Link href="/cmo?tab=ads" className="mb-3 inline-block text-[13px] text-ink-3 hover:text-ink">← AI CMO and Ads</Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <AgentAvatar working={working} size={44} />
            <div className="min-w-0">
              <p className="text-[12px] uppercase tracking-[0.14em] text-ink-3">{AGENT_NAME} · ads agent · <AdBadge state={p.status} /></p>
              <h1 className="text-[34px] sm:text-[46px] font-light tracking-tight leading-[1.05] mt-1">{p.name}</h1>
              {p.brand?.oneLiner && <p className="text-ink-2 mt-1 max-w-2xl">{p.brand.oneLiner}</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {p.brand && <Link href={`/cmo?brand=${id}`} className="inline-flex items-center gap-1.5 rounded-full bg-ultra px-4 py-2 text-sm font-semibold text-white">Give the CMO a goal</Link>}
            {ads.some((a: any) => ["approved", "launched", "paused"].includes(a.status) && a.resourceId) && <a href={`/api/ads/${id}/export`} className="inline-flex items-center gap-1.5 rounded-full border border-[#3a3a41] px-4 py-2 text-sm font-semibold hover:border-ink-3"><Package size={15} aria-hidden /> Export approved</a>}
            <Button variant="ghost" small onClick={() => confirm("Delete this brand and its ads from Plinkmind? Ads already in Meta are not changed.") && run("delete", async () => { await api(`/api/ads/${id}`, { method: "DELETE" }); router.push("/cmo?tab=ads"); })}><Trash2 size={14} aria-hidden /> Delete</Button>
          </div>
        </div>
        <div className="mt-4"><StageTracker done={stageDone(p, ads)} current={tab} onPick={setTab} /></div>
      </header>
      {p.status === "failed" && p.error && <div className="mb-3"><ErrorBanner error={p.error} /></div>}
      <ErrorBanner error={actionError} />
      <div className="grid xl:grid-cols-[minmax(0,1fr)_380px] gap-5 items-start">
        <div className="min-w-0">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "flow", label: "Analysis" },
              { id: "brand", label: "Brand" },
              { id: "research", label: "Research" },
              { id: "instagram", label: "Instagram style" },
              { id: "creators", label: `AI creators (${p.creators.length})` },
              { id: "ads", label: `Ads (${ads.length})` },
              { id: "launch", label: "Launch and results" },
            ]}
          />
          {tab === "flow" && <FlowTab data={data} working={working} busy={busy === "analyse"} analyse={() => run("analyse", () => api(`/api/ads/${id}/research`, { body: {} }), "Analysis started")} />}
          {tab === "brand" && <BrandTab {...props} />}
          {tab === "research" && <ResearchTab {...props} setup={setup} goToAds={() => setTab("ads")} />}
          {tab === "instagram" && <InstagramTab {...props} linkProblem={setup.instagramLinks} />}
          {tab === "creators" && <CreatorsTab {...props} setup={setup} makeAds={(creatorId) => { setPreset({ creatorId }); setTab("ads"); }} />}
          {tab === "ads" && <AdsTab {...props} ads={ads} setup={setup} preset={preset} goToCreators={() => setTab("creators")} />}
          {tab === "launch" && <LaunchTab {...props} ads={ads} setup={setup} />}
        </div>
        <div className="xl:sticky xl:top-5">
          <AgentConsole projectId={id} log={p.log ?? []} working={working} suggestions={suggestionsFor(p, ads)} onSent={reload} />
        </div>
      </div>
    </>
  );
}

type TabProps = { p: any; busy: string | null; working: boolean; run: (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void>; id: string };

function BrandTab({ p, busy, working, run, id }: TabProps) {
  const b = p.brand;
  const [url, setUrl] = useState(p.url);
  if (!b) {
    return (
      <Panel>
        {working ? <Loading label="Reading the website" /> : <Empty title="No brand profile yet">Scan the website to learn the brand.</Empty>}
        {!working && <div className="mt-3"><Button busy={busy === "scan"} onClick={() => run("scan", () => api(`/api/ads/${id}/scan`, { body: { url } }), "Scan started")}>Scan website</Button></div>}
      </Panel>
    );
  }
  return (
    <div className="grid lg:grid-cols-[1.4fr_1fr] gap-4 items-start">
      <Panel title="What the website says">
        <dl className="space-y-3 text-sm">
          <div><dt className="font-semibold">Brand</dt><dd>{b.name} · <a className="underline" href={b.url} target="_blank" rel="noreferrer">{b.url}</a></dd></div>
          <div><dt className="font-semibold">What it sells</dt><dd>{b.oneLiner}</dd></div>
          <div><dt className="font-semibold">Products</dt><dd>{chips(b.products)}</dd></div>
          <div><dt className="font-semibold">Audience</dt><dd>{b.audience || "Not stated"}</dd></div>
          <div><dt className="font-semibold">Voice</dt><dd>{chips(b.tone)}</dd></div>
          <div><dt className="font-semibold">Benefits</dt><dd>{bullets(b.valueProps)}</dd></div>
          <div><dt className="font-semibold">Proof the site states</dt><dd>{bullets(b.proofPoints)}</dd></div>
          <div><dt className="font-semibold">Offers</dt><dd>{bullets(b.offers)}</dd></div>
          <div><dt className="font-semibold">Avoid saying</dt><dd>{bullets(b.avoid)}</dd></div>
        </dl>
      </Panel>
      <div className="space-y-4">
        <Panel title="Colors">
          <div className="flex gap-3 mb-3">
            {[["Main", b.palette.primary], ["Text", b.palette.ink], ...(b.palette.accent ? [["Accent", b.palette.accent]] : [])].map(([label, hex]) => (
              <div key={label} className="text-center text-[13px]"><div className="h-12 w-12 rounded-lg border border-line" style={{ background: hex }} /><div className="mt-1">{label}</div><div className="text-ink-3">{hex}</div></div>
            ))}
          </div>
          <p className="text-[13px] text-ink-3 mb-3">Ads use these colors. They were read from the website's own styles, so check them.</p>
          <Button small variant="secondary" busy={busy === "apply"} onClick={() => run("apply", () => api(`/api/ads/${id}/apply-brand`, { body: {} }), "Colors saved to Settings, under Brand")}>Use as app brand colors</Button>
        </Panel>
        <Panel title="Scan again">
          <Field label="Website"><Input value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
          <div className="mt-3"><Button small variant="secondary" disabled={working} busy={busy === "scan"} onClick={() => run("scan", () => api(`/api/ads/${id}/scan`, { body: { url } }), "Scan started")}><RefreshCw size={14} aria-hidden /> Scan again</Button></div>
        </Panel>
      </div>
    </div>
  );
}

function ResearchTab({ p, setup, busy, working, run, id, goToAds }: TabProps & { setup: any; goToAds: () => void }) {
  const r = p.research;
  const [competitors, setCompetitors] = useState((p.competitorNames ?? []).join(", "));
  const [remix, setRemix] = useState({ text: "", competitor: "", count: 3 });
  if (!p.brand) return <Panel><Empty title="Scan the brand first">Research uses the brand profile.</Empty></Panel>;
  const startRemix = () => run("remix", async () => { await api(`/api/ads/${id}/remix`, { body: { ...remix, useAiImages: false } }); goToAds(); }, "Remix started. New ads appear on the Ads tab.");
  return (
    <div className="space-y-4">
      <Panel title="Research the market">
        {!setup.webSearch && <div className="mb-3"><Notice tone="warn">Web search is not set up, so research uses the website and the AI's general knowledge. Add a free Tavily or Firecrawl key in Settings for live research.</Notice></div>}
        {!setup.meta.hasToken && <div className="mb-3"><Notice>Competitor ads come from Meta's Ad Library once a Meta token is saved in Settings. Without one, you can paste a competitor ad below to remix it.</Notice></div>}
        <Field label="Competitors" hint="Separate with commas. Leave empty to let the AI suggest them."><Input value={competitors} onChange={(e) => setCompetitors(e.target.value)} /></Field>
        <div className="mt-3"><Button disabled={working} busy={busy === "research"} onClick={() => run("research", () => api(`/api/ads/${id}/research`, { body: { competitors: competitors.split(",").map((c: string) => c.trim()).filter(Boolean) } }), "Research started")}>{r ? "Research again" : "Run research"}</Button></div>
        {r?.notes?.length > 0 && <div className="mt-3 space-y-2">{r.notes.map((n: string, i: number) => <Notice key={i}>{n}</Notice>)}</div>}
      </Panel>
      {working && p.status === "researching" && <Loading label="Researching" />}
      {r && (
        <>
          <Panel title="Audiences">
            <div className="grid md:grid-cols-2 gap-3">
              {r.personas.map((x: any, i: number) => (
                <div key={i} className="rounded-lg border border-line p-3 text-sm space-y-2">
                  <div className="flex items-center gap-2"><strong>{x.name}</strong>{x.underserved && <span className="rounded-md bg-good-soft text-good px-1.5 text-xs font-semibold">Underserved</span>}</div>
                  <p>{x.summary}</p>
                  <div><span className="font-semibold">Pains:</span> {x.pains.join("; ")}</div>
                  <div><span className="font-semibold">Wants:</span> {x.desires.join("; ")}</div>
                  <div><span className="font-semibold">Doubts:</span> {x.objections.join("; ")}</div>
                  <div><span className="font-semibold">Hooks:</span>{bullets(x.hooks)}</div>
                </div>
              ))}
            </div>
          </Panel>
          <div className="grid lg:grid-cols-2 gap-4 items-start">
            <Panel title="Angles to test">{r.angles.length ? <ul className="space-y-2 text-sm">{r.angles.map((a: any, i: number) => <li key={i}><strong>{a.name}.</strong> {a.why}</li>)}</ul> : <p className="text-ink-3 text-sm">None found.</p>}</Panel>
            <Panel title="What competitors leave out"><div className="text-sm">{bullets(r.gaps)}</div></Panel>
          </div>
          <Panel title={`Competitor ads (${r.competitorAds.length})`}>
            {!r.competitorAds.length ? <p className="text-sm text-ink-3">No competitor ads were found. Paste one below to remix it.</p> : (
              <ul className="divide-y divide-line">
                {r.competitorAds.map((a: any, i: number) => (
                  <li key={i} className="py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2 mb-1"><strong>{a.competitor}</strong>{a.daysRunning != null && <span className="text-ink-3">running {a.daysRunning} days</span>}{a.link && <a className="text-ultra inline-flex items-center gap-1" href={a.link} target="_blank" rel="noreferrer">View <ExternalLink size={12} aria-hidden /></a>}</div>
                    <p className="whitespace-pre-line line-clamp-4">{a.text}</p>
                    <div className="mt-2"><Button small variant="secondary" onClick={() => { setRemix({ ...remix, text: a.text, competitor: a.competitor }); document.getElementById("remix")?.scrollIntoView({ behavior: "smooth" }); }}><Shuffle size={14} aria-hidden /> Remix this idea</Button></div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {r.sources?.length > 0 && <Panel title="Sources"><ul className="text-sm space-y-1">{r.sources.map((s: any, i: number) => <li key={i}><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a></li>)}</ul></Panel>}
        </>
      )}
      <div id="remix">
        <Panel title="Remix a competitor ad">
          <p className="text-sm text-ink-3 mb-3">Paste an ad's text, from the list above or from facebook.com/ads/library. The AI keeps the idea and writes original ads for your brand. It does not copy the wording.</p>
          <div className="space-y-3">
            <Field label="Competitor ad text"><Textarea rows={4} value={remix.text} onChange={(e) => setRemix({ ...remix, text: e.target.value })} /></Field>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Competitor (optional)"><Input value={remix.competitor} onChange={(e) => setRemix({ ...remix, competitor: e.target.value })} /></Field>
              <Field label="How many ads"><Input type="number" min={1} max={6} value={remix.count} onChange={(e) => setRemix({ ...remix, count: Number(e.target.value) })} /></Field>
            </div>
            <Button disabled={working || remix.text.trim().length < 20} busy={busy === "remix"} onClick={startRemix}><Shuffle size={14} aria-hidden /> Make ads from this idea</Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button small variant="ghost" onClick={async () => { await navigator.clipboard.writeText(text).catch(() => {}); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {done ? "Copied" : "Copy caption"}
    </Button>
  );
}

const working = (p: any) => BUSY_STATES.includes(p.status);

function AdCard({ ad, p, busy, run, aiImages }: { ad: any; p: any; busy: string | null; run: TabProps["run"]; aiImages: boolean }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ hook: ad.hook, headline: ad.headline, primaryText: ad.primaryText, cta: ad.cta, visual: ad.visual as Record<string, string> });
  const locked = ["launching", "launched", "paused"].includes(ad.status);
  const creator = ad.creatorId ? p.creators.find((c: any) => c.id === ad.creatorId) : null;
  const save = () => run(`save-${ad.id}`, async () => {
    await api(`/api/ads/item/${ad.id}`, { method: "PATCH", body: form });
    if (!isVideo(ad.format)) await api(`/api/ads/item/${ad.id}/rerender`, { body: { useAiImages: false } });
    setEditing(false);
  }, "Ad updated");
  const setStatus = (status: string) => run(`status-${ad.id}`, () => api(`/api/ads/item/${ad.id}`, { method: "PATCH", body: { status } }));
  const caption = `${ad.primaryText}\n\n${ad.headline}`;
  return (
    <article className={`group rounded-2xl border bg-surface overflow-hidden flex flex-col transition-colors ${ad.status === "rejected" ? "opacity-50 border-line" : ad.verdict === "winner" ? "border-good" : ad.status === "approved" ? "border-ultra/60" : "border-line hover:border-[#3a3a41]"}`}>
      <div className="relative bg-black aspect-[4/5] flex items-center justify-center">
        {ad.resourceId ? (
          isVideo(ad.format) ? <video src={`/api/resources/${ad.resourceId}/file`} controls muted playsInline className="h-full w-full object-contain" /> : <img src={`/api/resources/${ad.resourceId}/file`} alt={ad.hook} className="h-full w-full object-cover" />
        ) : isVideo(ad.format) ? (
          <div className="p-5 text-center text-sm"><p className="mb-3 text-ink-2">{ad.error ? "The video could not be finished." : working(p) ? "Filming and rendering this video…" : "Storyboard ready. Open it to film and render."}</p><Link href={`/video/${ad.videoProjectId}`} className="inline-flex rounded-full bg-ultra px-4 py-2 font-semibold text-white">Open storyboard</Link></div>
        ) : <p className="text-sm text-ink-3 p-4">No image yet.</p>}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1"><AdBadge state={ad.status} />{ad.verdict && ad.verdict !== "learning" && <AdBadge state={ad.verdict} />}</div>
      </div>
      <div className="p-3.5 text-sm space-y-2 flex-1 flex flex-col">
        <div className="text-[12px] text-ink-3">{FORMAT_LABEL[ad.format] ?? ad.format}{ad.format === "static" ? ` · ${ad.template}` : ""}{creator ? ` · ${creator.name} (AI)` : ""}{ad.parentAdId ? " · variation" : ""}{ad.persona ? ` · ${ad.persona}` : ""}</div>
        {editing ? (
          <div className="space-y-2">
            <Field label="Hook"><Input value={form.hook} onChange={(e) => setForm({ ...form, hook: e.target.value })} /></Field>
            {Object.keys(form.visual).filter((k) => !k.startsWith("_")).map((k) => (
              <Field key={k} label={k}><Textarea rows={k === "items" || k === "text" ? 3 : 1} value={form.visual[k]} onChange={(e) => setForm({ ...form, visual: { ...form.visual, [k]: e.target.value } })} /></Field>
            ))}
            <Field label="Post text"><Textarea rows={3} value={form.primaryText} onChange={(e) => setForm({ ...form, primaryText: e.target.value })} /></Field>
            <Field label="Headline (under the ad)"><Input maxLength={60} value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} /></Field>
            <Field label="Button"><Select value={form.cta} onChange={(e) => setForm({ ...form, cta: e.target.value })}>{CTAS.map((c) => <option key={c} value={c}>{ctaLabel(c)}</option>)}</Select></Field>
            <div className="flex gap-2"><Button small busy={busy === `save-${ad.id}`} onClick={save}>Save and redraw</Button><Button small variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
          </div>
        ) : (
          <>
            <p className="whitespace-pre-line text-ink-2">{ad.primaryText}</p>
            <p className="font-semibold">{ad.headline} <span className="font-normal text-ink-3">· {ctaLabel(ad.cta)}</span></p>
          </>
        )}
        {ad.error && <p className="text-[13px] text-bad">{ad.error}</p>}
        {ad.metrics && <p className="text-[12px] text-ink-3">{formatNumber(ad.metrics.impressions)} impressions · CTR {pct(ad.metrics.ctr)}{ad.metrics.roas ? ` · ROAS ${ad.metrics.roas}` : ""}</p>}
        {!editing && (
          <div className="flex flex-wrap gap-1.5 pt-2 mt-auto border-t border-line">
            {!locked && ad.status !== "approved" && <Button small busy={busy === `status-${ad.id}`} onClick={() => setStatus("approved")}><Check size={14} aria-hidden /> Approve</Button>}
            {!locked && ad.status === "approved" && <Button small variant="secondary" onClick={() => setStatus("draft")}>Undo approval</Button>}
            {!locked && ad.status !== "rejected" && <Button small variant="ghost" onClick={() => setStatus("rejected")}><X size={14} aria-hidden /> Reject</Button>}
            {!locked && <Button small variant="ghost" onClick={() => setEditing(true)}>Edit</Button>}
            {ad.resourceId && <a href={`/api/resources/${ad.resourceId}/file`} download className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-ink-2 hover:bg-plane-2"><Download size={14} aria-hidden /> Download</a>}
            {ad.resourceId && <a href={`/api/ads/${p.id}/export?ad=${ad.id}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-ink-2 hover:bg-plane-2" title="Feed and vertical sizes, with the caption"><Package size={14} aria-hidden /> All sizes</a>}
            <CopyButton text={caption} />
            {!locked && !isVideo(ad.format) && (ad.format === "creator_photo" || (aiImages && ["bold", "meme"].includes(ad.template))) && aiImages && <Button small variant="ghost" busy={busy === `photo-${ad.id}`} onClick={() => run(`photo-${ad.id}`, () => api(`/api/ads/item/${ad.id}/rerender`, { body: { useAiImages: true } }), "Redrawn with a new AI photo")}><Sparkles size={14} aria-hidden /> New AI photo</Button>}
            {(ad.verdict === "winner" || ad.status === "approved" || locked) && <Button small variant="secondary" busy={busy === `var-${ad.id}`} onClick={() => run(`var-${ad.id}`, () => api(`/api/ads/item/${ad.id}/variations`, { body: { count: 4 } }), "Making 4 variations")}><Shuffle size={14} aria-hidden /> Variations</Button>}
            {!ad.metaAdId && <Button small variant="ghost" onClick={() => confirm("Delete this ad?") && run(`del-${ad.id}`, () => api(`/api/ads/item/${ad.id}`, { method: "DELETE" }))} aria-label="Delete ad"><Trash2 size={14} aria-hidden /></Button>}
          </div>
        )}
      </div>
    </article>
  );
}

function AdsTab({ p, ads, setup, busy, working, run, id, preset, goToCreators }: TabProps & { ads: any[]; setup: any; preset: { creatorId?: string } | null; goToCreators: () => void }) {
  const [form, setForm] = useState({ count: 6, formats: preset?.creatorId ? ["creator_video"] : ["static", "meme"], persona: "", creatorId: preset?.creatorId ?? "", useAiImages: false, note: "" });
  const [filter, setFilter] = useState("all");
  if (!p.brand) return <Panel><Empty title="Scan the brand first">Ads are written from the brand profile.</Empty></Panel>;
  const toggle = (f: string) => setForm({ ...form, formats: form.formats.includes(f) ? form.formats.filter((x) => x !== f) : [...form.formats, f] });
  const shown = ads.filter((a) => filter === "all" || (filter === "meta" ? Boolean(a.metaAdId) : a.status === filter));
  const hasCreators = p.creators.length > 0;
  const options: [string, string, boolean][] = [
    ["static", "Static images", true],
    ["meme", "Memes", true],
    ["video", "Video ads", true],
    ["creator_video", "AI creator videos", hasCreators],
    ["creator_photo", "AI creator photos", hasCreators && setup.aiImages],
  ];
  return (
    <div className="space-y-4">
      <Panel title="Make ads">
        {!p.research && <div className="mb-3"><Notice>Tip: run Research first, so ads target real audiences and angles.</Notice></div>}
        <div className="flex flex-wrap gap-2">
          {options.map(([k, label, enabled]) => (
            <button key={k} type="button" disabled={!enabled} onClick={() => toggle(k)} aria-pressed={form.formats.includes(k)} className={`rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors disabled:opacity-35 ${form.formats.includes(k) ? "border-ultra bg-ultra-soft text-white" : "border-line text-ink-2 hover:border-ink-3"}`}>{label}</button>
          ))}
        </div>
        {!hasCreators && <p className="mt-2 text-[13px] text-ink-3">AI creator ads need a creator. <button className="underline" onClick={goToCreators}>Create one</button>.{!setup.aiImages && " Creator photos also need an AI image provider."}</p>}
        <div className="grid md:grid-cols-3 gap-3 mt-3">
          <Field label="How many"><Input type="number" min={1} max={12} value={form.count} onChange={(e) => setForm({ ...form, count: Number(e.target.value) })} /></Field>
          <Field label="Audience">
            <Select value={form.persona} onChange={(e) => setForm({ ...form, persona: e.target.value })}>
              <option value="">Mix of all audiences</option>
              {p.research?.personas.map((x: any) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </Select>
          </Field>
          {hasCreators && (
            <Field label="AI creator">
              <Select value={form.creatorId} onChange={(e) => setForm({ ...form, creatorId: e.target.value })}>
                <option value="">Rotate through all</option>
                {p.creators.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {setup.aiImages && <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.useAiImages} onChange={() => setForm({ ...form, useAiImages: !form.useAiImages })} /> Add AI photos to bold ads and memes (uses your image provider, which may cost money)</label>}
        <Field label="Extra direction (optional)" className="mt-3"><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Focus on the free trial" /></Field>
        <div className="mt-4"><Button disabled={working || !form.formats.length} busy={busy === "generate"} onClick={() => run("generate", () => api(`/api/ads/${id}/generate`, { body: { ...form, persona: form.persona || undefined, creatorId: form.creatorId || undefined, note: form.note || undefined } }), `${AGENT_NAME} is making ads`)}><Sparkles size={14} aria-hidden /> Make ads</Button></div>
        {p.learnings?.length > 0 && <p className="mt-3 text-[13px] text-ink-3">New ads use {p.learnings.length} lesson(s) from earlier results.</p>}
      </Panel>
      {ads.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {[["all", "All"], ["draft", "To review"], ["approved", "Approved"], ["rejected", "Rejected"], ["meta", "In Meta"]].map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 font-semibold ${filter === k ? "bg-ultra text-white" : "border border-line text-ink-2"}`}>{label} ({k === "all" ? ads.length : ads.filter((a) => (k === "meta" ? a.metaAdId : a.status === k)).length})</button>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 2xl:grid-cols-3 gap-4">
            {shown.map((ad) => <AdCard key={ad.id} ad={ad} p={p} busy={busy} run={run} aiImages={setup.aiImages} />)}
          </div>
        </>
      )}
    </div>
  );
}

function CreatorCard({ c, p, setup, busy, run, id, makeAds }: { c: any; makeAds: (id: string) => void } & TabProps & { setup: any }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: c.name, persona: c.persona, look: c.look, style: c.style, voice: c.voice });
  return (
    <article className="rounded-2xl border border-line bg-surface overflow-hidden">
      <div className="relative aspect-[4/5] bg-black flex items-center justify-center">
        {c.portraitResourceId ? <img src={`/api/resources/${c.portraitResourceId}/file`} alt={`${c.name}, AI-generated`} className="h-full w-full object-cover" /> : <UserRound size={64} className="text-ink-3" aria-hidden />}
        <span className="absolute right-2 top-2 rounded-full bg-black/70 border border-white/40 px-2 py-0.5 text-[11px] font-bold">AI-generated</span>
      </div>
      <div className="p-3.5 space-y-2 text-sm">
        {editing ? (
          <>
            <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Look" hint="Changing it removes the portrait, because it no longer matches."><Textarea rows={4} value={form.look} onChange={(e) => setForm({ ...form, look: e.target.value })} /></Field>
            <Field label="Speaks to"><Input value={form.persona} onChange={(e) => setForm({ ...form, persona: e.target.value })} /></Field>
            <Field label="Style"><Input value={form.style} onChange={(e) => setForm({ ...form, style: e.target.value })} /></Field>
            <Field label="Voice"><Input value={form.voice} onChange={(e) => setForm({ ...form, voice: e.target.value })} /></Field>
            <div className="flex gap-2"><Button small busy={busy === `cu-${c.id}`} onClick={() => run(`cu-${c.id}`, async () => { await api(`/api/ads/${id}/creator-update`, { body: { creatorId: c.id, fields: form } }); setEditing(false); }, "Creator saved")}>Save</Button><Button small variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
          </>
        ) : (
          <>
            <p className="text-[19px] font-light">{c.name}</p>
            <p className="text-[12px] text-ink-3">Speaks to {c.persona} · {c.style}</p>
            <p className="text-ink-2 line-clamp-4">{c.look}</p>
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-line">
              <Button small onClick={() => makeAds(c.id)}><Sparkles size={14} aria-hidden /> Make ads</Button>
              {setup.aiImages && <Button small variant="secondary" busy={busy === `portrait-${c.id}`} onClick={() => run(`portrait-${c.id}`, () => api(`/api/ads/${id}/creator-portrait`, { body: { creatorId: c.id } }), "Portrait drawn")}>{c.portraitResourceId ? "New portrait" : "Draw portrait"}</Button>}
              <Button small variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
              <Button small variant="ghost" aria-label={`Delete ${c.name}`} onClick={() => confirm(`Delete ${c.name}? Ads already made keep their images.`) && run(`cd-${c.id}`, () => api(`/api/ads/${id}/creator-delete`, { body: { creatorId: c.id } }))}><Trash2 size={14} aria-hidden /></Button>
            </div>
          </>
        )}
      </div>
    </article>
  );
}

function CreatorsTab({ p, setup, busy, working, run, id, makeAds }: TabProps & { setup: any; makeAds: (creatorId: string) => void }) {
  const [count, setCount] = useState(2);
  if (!p.brand) return <Panel><Empty title="Scan the brand first">Creators are designed for the brand's audience.</Empty></Panel>;
  return (
    <div className="space-y-4">
      <Panel title="AI creators">
        <p className="text-sm text-ink-2 max-w-2xl">Photorealistic, fictional presenters for UGC-style ads. {AGENT_NAME} keeps each one's look identical in every prompt, so they stay recognisable across ads.</p>
        <div className="mt-3"><Notice>Every ad with an AI creator gets a visible <strong>AI-generated</strong> label and a line in its caption. India's ASCI and Meta both expect AI people in ads to be disclosed. Creators present and demonstrate the product, and never claim personal results, because that would be a fake testimonial.</Notice></div>
        {!setup.aiImages && <p className="mt-3 text-[13px] text-ink-3">Portraits and creator photos need an AI image provider in Settings. Creator videos work with any AI video provider, including the free Zhipu one.</p>}
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <Field label="How many"><Input type="number" min={1} max={4} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-24" /></Field>
          <Button disabled={working} busy={busy === "creators"} onClick={() => run("creators", () => api(`/api/ads/${id}/creators`, { body: { count } }), `${AGENT_NAME} is designing creators`)}><UserRound size={14} aria-hidden /> Create AI creators</Button>
        </div>
      </Panel>
      {p.creators.length > 0 && <div className="grid sm:grid-cols-2 2xl:grid-cols-3 gap-4">{p.creators.map((c: any) => <CreatorCard key={c.id} c={c} p={p} setup={setup} busy={busy} working={working} run={run} id={id} makeAds={makeAds} />)}</div>}
    </div>
  );
}

function LaunchTab({ p, ads, setup, busy, working, run, id }: TabProps & { ads: any[]; setup: any }) {
  const ready = ads.filter((a) => ["approved", "failed"].includes(a.status) && a.resourceId);
  const inMeta = ads.filter((a) => a.metaAdId);
  const [selected, setSelected] = useState<string[]>([]);
  const [form, setForm] = useState({ dailyBudget: p.meta?.dailyBudget ?? 500, countries: (p.meta?.countries ?? ["IN"]).join(", "), link: p.brand?.url ?? "" });
  const [confirmBudget, setConfirmBudget] = useState("");
  const measure = useMemo(() => (inMeta.some((a) => a.metrics?.roas) ? "ROAS" : inMeta.some((a) => a.metrics?.conversions) ? "cost per result" : "click-through rate"), [inMeta]);
  const winners = inMeta.filter((a) => a.verdict === "winner");
  const target: number | null = p.meta?.targetCpa ?? null;
  const [targetInput, setTargetInput] = useState(target ? String(target) : "");
  const stops = new Map(inMeta.map((a) => [a.id, a.status === "paused" ? null : stopCheck(a.metrics, target)]));
  const losers = inMeta.filter((a) => a.status !== "paused" && (a.verdict === "loser" || stops.get(a.id)?.level === "stop"));

  if (!setup.meta.ready) {
    return (
      <Panel title="Connect Meta Ads">
        <Notice tone="warn">{setup.meta.problem}</Notice>
        <p className="text-sm mt-3">Add your access token, ad account ID and Page ID in <Link className="underline font-semibold" href="/settings">Settings</Link>, under Meta Ads. The steps are shown there. Approved ads stay here until then, and you can still download them from the library and upload them in Ads Manager yourself.</p>
      </Panel>
    );
  }
  return (
    <div className="space-y-4">
      <Panel title="Send approved ads to Meta">
        {!ready.length ? <p className="text-sm text-ink-3">No approved ads are ready. Approve ads on the Ads tab first. Video ads need to be rendered.</p> : (
          <>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 mb-3">
              {ready.map((a) => (
                <label key={a.id} className="flex items-start gap-2 rounded-lg border border-line p-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={selected.includes(a.id)} onChange={() => setSelected(selected.includes(a.id) ? selected.filter((x) => x !== a.id) : [...selected, a.id])} />
                  <span><span className="font-semibold">{a.hook}</span><br /><span className="text-ink-3">{a.format === "static" ? a.template : a.format}{a.status === "failed" ? " · failed before, retry" : ""}</span></span>
                </label>
              ))}
            </div>
            <div className="grid md:grid-cols-3 gap-3">
              <Field label="Daily budget" hint={`In your ad account's currency. Your limit is ${setup.maxDailyAdBudget}.`}><Input type="number" min={1} max={setup.maxDailyAdBudget} value={form.dailyBudget} onChange={(e) => setForm({ ...form, dailyBudget: Number(e.target.value) })} /></Field>
              <Field label="Countries" hint="Two-letter codes, separated by commas."><Input value={form.countries} onChange={(e) => setForm({ ...form, countries: e.target.value })} /></Field>
              <Field label="Ad link"><Input value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} /></Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 items-center">
              <Button disabled={working || !selected.length} busy={busy === "launch"} onClick={() => run("launch", async () => { await api(`/api/ads/${id}/launch`, { body: { adIds: selected, dailyBudget: form.dailyBudget, countries: form.countries.split(/[\s,]+/).filter(Boolean), link: form.link } }); setSelected([]); }, "Sending ads to Meta, paused")}>Send {selected.length || ""} ad(s) to Meta, paused</Button>
              <span className="text-[13px] text-ink-3">Nothing spends money yet. Meta also reviews each ad before it can run.</span>
            </div>
          </>
        )}
      </Panel>

      {p.meta?.campaignId && (
        <Panel title="Campaign">
          <div className="text-sm space-y-1 mb-3">
            <p>Status: <strong>{p.meta.live ? "Live, spending" : "Paused, not spending"}</strong></p>
            <p>Daily budget: <strong>{p.meta.dailyBudget}</strong> · Countries: {p.meta.countries?.join(", ")} · Campaign ID {p.meta.campaignId}</p>
            <p className="text-ink-3">The objective is website traffic, with Meta's automatic audience. Change targeting in Ads Manager if you need more control.</p>
          </div>
          {p.meta.live ? (
            <Button variant="secondary" busy={busy === "pause"} onClick={() => run("pause", () => api(`/api/ads/${id}/pause`, { body: {} }), "Campaign paused")}><Pause size={14} aria-hidden /> Pause campaign</Button>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={`Type ${p.meta.dailyBudget} to confirm the daily budget`}><Input value={confirmBudget} onChange={(e) => setConfirmBudget(e.target.value)} inputMode="decimal" /></Field>
              <Button disabled={Number(confirmBudget) !== p.meta.dailyBudget} busy={busy === "live"} onClick={() => run("live", async () => { await api(`/api/ads/${id}/live`, { body: { confirmBudget: Number(confirmBudget) } }); setConfirmBudget(""); }, "Campaign is live")}><Play size={14} aria-hidden /> Go live</Button>
            </div>
          )}
        </Panel>
      )}

      {inMeta.length > 0 && (
        <Panel title="Results" action={<Button small variant="secondary" busy={busy === "results"} onClick={() => run("results", () => api(`/api/ads/${id}/results`, { body: {} }), "Results updated")}><RefreshCw size={14} aria-hidden /> Refresh results</Button>}>
          <p className="text-[13px] text-ink-3 mb-3">{p.meta?.syncedAt ? `Updated ${formatDate(p.meta.syncedAt)}.` : "Not read yet."} Ads are compared by {measure} once each has 1,000 impressions. Meta's numbers can take a few hours to settle.</p>
          <form
            className="mb-3 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const cost = Number(targetInput);
              void run("target", () => api(`/api/ads/${id}/target`, { body: { targetCpa: cost > 0 ? cost : null } }), cost > 0 ? "Target saved" : "Target removed");
            }}
          >
            <Field label="Most you want to pay for one sale or lead" hint={`An ad that spends ${STOP_AT} times this with no result is marked to pause. You press the button. Needs the Meta pixel or lead forms, so results are counted.`}>
              <Input type="number" min={0} step="any" value={targetInput} onChange={(e) => setTargetInput(e.target.value)} placeholder="500" className="sm:max-w-[200px]" />
            </Field>
            <Button type="submit" small variant="secondary" busy={busy === "target"}>Save</Button>
          </form>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-ink-3 border-b border-line">{["Ad", "Status", "Verdict", "Impressions", "Spend", "CTR", "Cost per click", "Cost per result", "ROAS", "Thumbstop", "Hold rate"].map((h) => <th key={h} className="py-2 pr-3 font-semibold whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {inMeta.map((a) => (
                  <tr key={a.id} className="border-b border-line">
                    <td className="py-2 pr-3 max-w-[240px]"><div className="truncate font-semibold">{a.hook}</div><div className="text-[12px] text-ink-3">{a.format === "static" ? a.template : a.format}</div>{stops.get(a.id) && <div className={`text-[12px] font-semibold ${stops.get(a.id)!.level === "stop" ? "text-bad" : "text-warn"}`}>{stops.get(a.id)!.level === "stop" ? "Pause it: " : "Watch: "}{stops.get(a.id)!.reason}</div>}</td>
                    <td className="py-2 pr-3"><AdBadge state={a.status} /></td>
                    <td className="py-2 pr-3">{a.verdict ? <AdBadge state={a.verdict} /> : "–"}</td>
                    <td className="py-2 pr-3">{a.metrics ? formatNumber(a.metrics.impressions) : "–"}</td>
                    <td className="py-2 pr-3">{money(a.metrics?.spend)}</td>
                    <td className="py-2 pr-3">{pct(a.metrics?.ctr)}</td>
                    <td className="py-2 pr-3">{money(a.metrics?.cpc)}</td>
                    <td className="py-2 pr-3">{money(a.metrics?.cpa)}</td>
                    <td className="py-2 pr-3">{a.metrics?.roas ?? "–"}</td>
                    <td className="py-2 pr-3">{pct(a.metrics?.thumbstop)}</td>
                    <td className="py-2 pr-3">{pct(a.metrics?.holdRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {winners.map((w) => <Button key={w.id} small busy={busy === `var-${w.id}`} onClick={() => run(`var-${w.id}`, () => api(`/api/ads/item/${w.id}/variations`, { body: { count: 4 } }), "Making 4 variations of the winner")}><Shuffle size={14} aria-hidden /> 4 variations of "{w.hook.slice(0, 30)}"</Button>)}
            {losers.length > 0 && <Button small variant="secondary" busy={busy === "losers"} onClick={() => confirm(`Pause ${losers.length} losing ad(s) in Meta?`) && run("losers", () => api(`/api/ads/${id}/pause`, { body: { adIds: losers.map((l) => l.id) } }), "Losing ads paused")}><Pause size={14} aria-hidden /> Pause {losers.length} losing ad(s)</Button>}
          </div>
        </Panel>
      )}

      {p.learnings?.length > 0 && (
        <Panel title="What the results taught us">
          <p className="text-[13px] text-ink-3 mb-2">These lessons go into every new batch of ads.</p>
          <ul className="text-sm space-y-1">{[...p.learnings].reverse().map((l: any, i: number) => <li key={i}><AdBadge state={l.kind} /> {l.summary}</li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
