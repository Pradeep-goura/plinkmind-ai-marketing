"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Package, Trash2 } from "lucide-react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Loading, Tabs, useToast } from "@/components/ui";
import { AdBadge, AGENT_NAME, BUSY_STATES } from "@/components/ads-ui";
import { AgentAvatar, AgentConsole, StageTracker, stageDone } from "@/components/agent-console";

const loading = () => <Loading />;
// Each tab loads when it is opened, so the page itself stays small.
const tab = <P,>(pick: (m: typeof import("@/components/ads-tabs")) => React.ComponentType<P>) => dynamic(() => import("@/components/ads-tabs").then(pick), { loading });
const BrandTab = tab((m) => m.BrandTab);
const ResearchTab = tab((m) => m.ResearchTab);
const CreatorsTab = tab((m) => m.CreatorsTab);
const AdsTab = tab((m) => m.AdsTab);
const LaunchTab = tab((m) => m.LaunchTab);
const FlowTab = dynamic(() => import("@/components/market-flow").then((m) => m.FlowTab), { loading });
const InstagramTab = dynamic(() => import("@/components/instagram-style").then((m) => m.InstagramTab), { loading });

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
  const { toast } = useToast();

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

  // Nothing is asked first, because it can be undone. Ads already in Meta are not changed.
  async function remove() {
    setBusy("delete");
    setActionError(null);
    try {
      const { undo } = await api<{ undo: string }>(`/api/ads/${id}`, { method: "DELETE" });
      router.push("/cmo?tab=ads");
      toast({ text: `${data.project.name} deleted. Ads already in Meta are not changed.`, undo, onUndone: () => router.push(`/ads/${id}`) });
    } catch (err) {
      setActionError(err);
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
            {ads.some((a: any) => ["approved", "launched", "paused"].includes(a.status) && a.resourceId) && <a href={`/api/ads/${id}/export`} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-4 py-2 text-sm font-semibold hover:border-ink-3"><Package size={15} aria-hidden /> Export approved</a>}
            <Button variant="ghost" small busy={busy === "delete"} onClick={remove}><Trash2 size={14} aria-hidden /> Delete</Button>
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
