"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, FormErrors, Input, Loading, Panel } from "@/components/ui";
import { AdBadge, AGENT_NAME, BUSY_STATES } from "@/components/ads-ui";
import { AgentAvatar } from "@/components/agent-console";
import { AccountFields } from "@/components/instagram-style";

/** The brands Ember works on. Shown inside the AI CMO page, because Ember is part of the same team. */
export function EmberBrands() {
  const router = useRouter();
  const { data, error, loading, reload } = useApi<any[]>("/api/ads", { poll: (d) => (d?.some((p) => BUSY_STATES.includes(p.status)) ? 3000 : false) });
  const [url, setUrl] = useState("");
  const [competitors, setCompetitors] = useState("");
  const [insta, setInsta] = useState({ own: "", references: [""] });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const project = await api("/api/ads", { body: { url, competitors: competitors.split(",").map((c) => c.trim()).filter(Boolean), instagram: insta.own, references: insta.references } });
      router.push(`/ads/${project.id}`);
    } catch (err) {
      setFormError(err);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="mb-5 flex items-start gap-3 max-w-3xl">
        <AgentAvatar working={Boolean(data?.some((p) => BUSY_STATES.includes(p.status)))} size={44} />
        <div>
          <h2 className="text-[26px] font-light tracking-tight">{AGENT_NAME} makes the ads</h2>
          <p className="text-ink-2">{AGENT_NAME} is on the CMO's team. It studies the brand and its competitors for every goal, and makes the ads the plan asks for. Add any company's website here and the CMO knows it at once: the next goal can be for that company. Open a brand to direct {AGENT_NAME} yourself, make AI creators, or launch ads.</p>
        </div>
      </div>
      <div className="grid lg:grid-cols-[1fr_1.1fr] gap-4 items-start">
        <Panel title="Add a brand">
          <form onSubmit={submit} className="space-y-3">
            <FormErrors error={formError} names={["url"]}>
            <Field label="Website" name="url"><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="plinkmind.tech" required /></Field>
            <p className="text-[13px] text-ink-3">That is all the team needs. It finds your competitors and Instagram accounts and studies them by itself.</p>
            <details className="rounded-xl border border-line px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold">I already know some competitors or accounts (optional)</summary>
              <div className="mt-3 space-y-3">
            <Field label="Competitors (optional)" hint="Separate names with commas. Leave empty and the team finds them."><Input value={competitors} onChange={(e) => setCompetitors(e.target.value)} placeholder="8th Wall, Zappar" /></Field>
            <AccountFields own={insta.own} references={insta.references} onChange={(own, references) => setInsta({ own, references })} />
              </div>
            </details>
            <ErrorBanner error={formError} />
            <Button type="submit" busy={busy}>Start with this website</Button>
            </FormErrors>
          </form>
          <ol className="mt-5 grid grid-cols-2 gap-2 text-[13px]">
            {["Reads your website", "Finds 5 competitors", "Shows what to fix", "Plans and makes posts and ads", "You confirm every budget", "Reports every week"].map((t, i) => (
              <li key={t} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-ultra-soft text-[11px] font-bold text-ink">{i + 1}</span>{t}</li>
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
