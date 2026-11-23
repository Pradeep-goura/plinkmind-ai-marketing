"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, Panel } from "@/components/ui";
import { AdBadge, AGENT_NAME, BUSY_STATES } from "@/components/ads-ui";
import { AgentAvatar } from "@/components/agent-console";

export default function AdsStudioPage() {
  const router = useRouter();
  const { data, error, loading, reload } = useApi<any[]>("/api/ads", { poll: (d) => (d?.some((p) => BUSY_STATES.includes(p.status)) ? 3000 : false) });
  const [url, setUrl] = useState("");
  const [competitors, setCompetitors] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const project = await api("/api/ads", { body: { url, competitors: competitors.split(",").map((c) => c.trim()).filter(Boolean) } });
      router.push(`/ads/${project.id}`);
    } catch (err) {
      setFormError(err);
      setBusy(false);
    }
  }

  return (
    <>
      <header className="mb-7 max-w-3xl">
        <div className="flex items-center gap-3">
          <AgentAvatar working={Boolean(data?.some((p) => BUSY_STATES.includes(p.status)))} size={44} />
          <p className="text-[12px] uppercase tracking-[0.14em] text-ink-3">Ads Studio · meet {AGENT_NAME}, your ads agent</p>
        </div>
        <h1 className="mt-4 text-[44px] sm:text-[64px] font-light tracking-tight leading-[1.02]">Your next winning ad,<br /><span className="text-ultra">one link away.</span></h1>
        <p className="mt-4 text-ink-2 text-[17px]">Give {AGENT_NAME} a website. It learns the brand, studies competitors and customers, makes statics, memes, videos and AI creator ads for you to approve, and learns from every result.</p>
      </header>
      <div className="grid lg:grid-cols-[1fr_1.1fr] gap-4 items-start">
        <Panel title="Start with a website">
          <form onSubmit={submit} className="space-y-3">
            <Field label="Website"><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="plinkmind.world" required /></Field>
            <Field label="Competitors (optional)" hint="Separate names with commas. Leave empty and the research step will suggest some."><Input value={competitors} onChange={(e) => setCompetitors(e.target.value)} placeholder="8th Wall, Zappar" /></Field>
            <ErrorBanner error={formError} />
            <Button type="submit" busy={busy}>Start with this website</Button>
          </form>
          <ol className="mt-5 grid grid-cols-2 gap-2 text-[13px]">
            {["Learns your brand", "Studies competitors", "Makes ads and AI creators", "You approve", "Export, or launch on Meta", "Learns from results"].map((t, i) => (
              <li key={t} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-ultra-soft text-[11px] font-bold text-white">{i + 1}</span>{t}</li>
            ))}
          </ol>
        </Panel>
        <Panel title="Your brands" flush>
          {loading && !data ? <Loading /> : error && !data ? <ErrorBanner error={error} onRetry={reload} /> : !data?.length ? (
            <div className="p-4"><Empty title="No brands yet">Scan a website to start.</Empty></div>
          ) : (
            <ul className="divide-y divide-line">
              {data.map((p) => (
                <li key={p.id}>
                  <Link href={`/ads/${p.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-plane-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{p.name}</div>
                      <div className="text-[13px] text-ink-3 truncate">{p.brand?.oneLiner || p.url} · {formatDate(p.updatedAt)}</div>
                    </div>
                    <AdBadge state={p.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
