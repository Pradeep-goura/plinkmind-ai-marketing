"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, PageHeader, Panel, StatusBadge, Textarea } from "@/components/ui";

export default function CampaignsPage() {
  const router = useRouter();
  const { data, error, loading, reload } = useApi<any[]>("/api/campaigns", { poll: 5000 });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", objective: "", audience: "", market: "", channels: "", startDate: "", endDate: "", budget: "", kpis: "" });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const row = await api("/api/campaigns", { body: { ...form, channels: form.channels.split(",").map((c) => c.trim()).filter(Boolean), startDate: form.startDate || null, endDate: form.endDate || null, budget: form.budget || null } });
      router.push(`/campaigns/${row.id}`);
    } catch (err) {
      setFormError(err);
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Campaign Manager" description="Objectives, audiences, assets and progress. Progress comes from actual task states." action={<Button onClick={() => setOpen(!open)}>{open ? "Close" : "New campaign"}</Button>} />
      {open && (
        <Panel title="New campaign" className="mb-4">
          <form onSubmit={submit} className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Name"><Input value={form.name} onChange={set("name")} placeholder="WebAR for real estate" /></Field>
              <Field label="Geographic market"><Input value={form.market} onChange={set("market")} placeholder="India" /></Field>
              <Field label="Objective"><Input value={form.objective} onChange={set("objective")} /></Field>
              <Field label="Audience"><Input value={form.audience} onChange={set("audience")} /></Field>
              <Field label="Channels" hint="Separate with commas"><Input value={form.channels} onChange={set("channels")} placeholder="Instagram, LinkedIn" /></Field>
              <Field label="Budget (optional)"><Input value={form.budget} onChange={set("budget")} placeholder="Organic only" /></Field>
              <Field label="Start date"><Input type="date" value={form.startDate} onChange={set("startDate")} /></Field>
              <Field label="End date"><Input type="date" value={form.endDate} onChange={set("endDate")} /></Field>
            </div>
            <Field label="KPIs" hint="One per line"><Textarea rows={3} value={form.kpis} onChange={set("kpis")} /></Field>
            <ErrorBanner error={formError} />
            <Button type="submit" busy={busy}>Create campaign</Button>
          </form>
        </Panel>
      )}
      {loading && !data ? <Loading /> : error && !data ? <ErrorBanner error={error} onRetry={reload} /> : !data?.length ? (
        <Panel><Empty title="No campaigns yet" action={<Link href="/commander"><Button variant="secondary">Ask the Commander</Button></Link>}>Create one here, or ask the Commander to plan one for you.</Empty></Panel>
      ) : (
        <ul className="bg-surface border border-line rounded-2xl divide-y divide-line overflow-hidden">
          {data.map((c) => {
            const pct = c.tasksTotal ? Math.round((c.tasksCompleted / c.tasksTotal) * 100) : 0;
            return (
              <li key={c.id}>
                <Link href={`/campaigns/${c.id}`} className="block px-4 sm:px-5 py-3.5 hover:bg-plane transition-colors">
                  <div className="flex justify-between gap-3"><span className="font-semibold min-w-0 break-words">{c.name}</span><StatusBadge status={c.status} /></div>
                  {c.objective && <p className="text-sm text-ink-2 line-clamp-1 mt-0.5">{c.objective}</p>}
                  <div className="flex items-center gap-3 mt-2">
                    <div className="h-1.5 rounded-full bg-plane-2 flex-1 max-w-64 overflow-hidden"><div className="h-full bg-good rounded-full" style={{ width: `${pct}%` }} /></div>
                    <p className="text-[13px] text-ink-3">{c.tasksTotal ? `${c.tasksCompleted} of ${c.tasksTotal} tasks` : "No tasks yet"}, {c.contentCount} content items</p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
