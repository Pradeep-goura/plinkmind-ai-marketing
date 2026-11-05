"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api, formatDate, formatNumber, isFinal, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, PageHeader, Panel, Select, StatusBadge, Textarea, TrustBadge, useToast } from "@/components/ui";
import { useAgents, WorkflowRun } from "@/components/workflow";

export default function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const agents = useAgents();
  const { data, error, loading, reload } = useApi<any>(`/api/campaigns/${id}`, { poll: (d) => (d?.workflows?.some((w: any) => !isFinal(w.status)) ? 2500 : false) });
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();

  useEffect(() => {
    if (data?.campaign && !form) setForm({ ...data.campaign, channels: data.campaign.channels.join(", ") });
  }, [data, form]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const { campaign, tasks, content, resources, workflows, totals } = data;
  const steps = tasks.filter((t: any) => t.kind === "step");
  const completed = steps.filter((t: any) => t.status === "COMPLETED").length;
  const pct = steps.length ? Math.round((completed / steps.length) * 100) : 0;
  const active = workflows.find((w: any) => !isFinal(w.status)) ?? workflows.find((w: any) => w.status === "FAILED");

  async function run(action: string) {
    setBusy(action);
    setActionError(null);
    try {
      await api(`/api/campaigns/${id}`, { body: { action } });
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setActionError(null);
    try {
      await api(`/api/campaigns/${id}`, { method: "PATCH", body: { name: form.name, objective: form.objective, audience: form.audience, market: form.market, channels: form.channels.split(",").map((c: string) => c.trim()).filter(Boolean), startDate: form.startDate || null, endDate: form.endDate || null, budget: form.budget || null, kpis: form.kpis, status: form.status } });
      await reload();
      toast("Campaign saved");
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }
  const set = (k: string) => (e: React.ChangeEvent<any>) => setForm({ ...form, [k]: e.target.value });

  return (
    <>
      {toastNode}
      <Link href="/campaigns" className="text-sm font-semibold text-ultra hover:underline">Campaign Manager</Link>
      <div className="mt-2">
        <PageHeader
          title={campaign.name}
          description={campaign.objective}
          action={
            <div className="flex gap-2 flex-wrap">
              <a href={`/api/campaigns/${id}/export`}><Button variant="secondary"><Download size={15} aria-hidden /> Presentation (.pptx)</Button></a>
              <Button variant="secondary" busy={busy === "performance_review"} onClick={() => run("performance_review")}>Review performance</Button>
              <Button busy={busy === "generate_plan"} onClick={() => run("generate_plan")}>Generate campaign plan</Button>
            </div>
          }
        />
      </div>
      <div className="mb-3"><ErrorBanner error={actionError} /></div>
      {active && <div className="mb-4"><WorkflowRun id={active.id} agents={agents} onFinished={reload} /></div>}

      <div className="grid lg:grid-cols-[1.4fr_1fr] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <Panel title="Progress">
            <div className="flex items-center gap-3">
              <div className="h-2 rounded-full bg-plane-2 flex-1 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Campaign progress"><div className="h-full bg-good rounded-full" style={{ width: `${pct}%` }} /></div>
              <p className="text-sm font-semibold whitespace-nowrap">{steps.length ? `${completed} of ${steps.length} tasks` : "No tasks yet"}</p>
            </div>
            {steps.length > 0 && (
              <ul className="mt-3 divide-y divide-line">
                {steps.map((t: any) => (
                  <li key={t.id} className="flex justify-between gap-3 py-1.5 text-sm">
                    <Link href={`/collaboration?workflow=${t.workflowId}`} className="hover:underline min-w-0 truncate">{t.title} <span className="text-ink-3">({agents.find((a) => a.id === t.agentId)?.name})</span></Link>
                    <StatusBadge status={t.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title={`Content assets (${content.length})`} flush>
            {content.length === 0 ? <Empty title="No content yet">Generate the plan, or attach content from Content Studio.</Empty> : (
              <ul className="divide-y divide-line border-t border-line">
                {content.map((c: any) => (
                  <li key={c.id}>
                    <Link href={`/content/${c.id}`} className="flex justify-between gap-3 px-4 sm:px-5 py-2.5 hover:bg-plane text-sm">
                      <span className="min-w-0"><span className="block truncate font-medium">{c.title}</span>{c.scheduledFor && <span className="text-[13px] text-ink-3">{formatDate(c.scheduledFor)}</span>}</span>
                      <StatusBadge status={c.publicationStatus === "unpublished" ? c.approvalStatus : c.publicationStatus} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title={`Library resources (${resources.length})`}>
            {resources.length === 0 ? <p className="text-sm text-ink-2">Research and media from this campaign will appear here.</p> : (
              <ul className="space-y-2 text-sm">
                {resources.map((r: any) => <li key={r.id} className="flex justify-between gap-3 items-baseline"><Link href={`/resources/${r.id}`} className="text-ultra hover:underline min-w-0 truncate">{r.title}</Link><TrustBadge level={r.trustLevel} /></li>)}
              </ul>
            )}
          </Panel>
        </div>
        <div className="space-y-4 min-w-0">
          <Panel title="Results">
            {totals.length === 0 ? <p className="text-sm text-ink-2">No results yet. <Link href="/analytics" className="text-ultra underline">Import a CSV</Link> and choose this campaign.</p> : (
              <dl className="grid grid-cols-2 gap-3">{totals.map((t: any) => <div key={t.metric}><dd className="font-display text-xl font-bold">{formatNumber(t.total)}</dd><dt className="text-[13px] text-ink-2 capitalize">{t.metric.replaceAll("_", " ")}</dt></div>)}</dl>
            )}
          </Panel>
          {form && (
            <Panel title="Campaign details">
              <form onSubmit={save} className="space-y-2.5">
                <Field label="Name"><Input value={form.name} onChange={set("name")} /></Field>
                <Field label="Status">
                  <Select value={form.status} onChange={set("status")}>
                    <option value="draft">Draft</option><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option>
                  </Select>
                </Field>
                <Field label="Objective"><Textarea rows={2} value={form.objective} onChange={set("objective")} /></Field>
                <Field label="Audience"><Textarea rows={2} value={form.audience} onChange={set("audience")} /></Field>
                <Field label="Geographic market"><Input value={form.market} onChange={set("market")} /></Field>
                <Field label="Channels"><Input value={form.channels} onChange={set("channels")} /></Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Start date"><Input type="date" value={form.startDate ?? ""} onChange={set("startDate")} /></Field>
                  <Field label="End date"><Input type="date" value={form.endDate ?? ""} onChange={set("endDate")} /></Field>
                </div>
                <Field label="Budget"><Input value={form.budget ?? ""} onChange={set("budget")} /></Field>
                <Field label="KPIs"><Textarea rows={3} value={form.kpis} onChange={set("kpis")} /></Field>
                <Button type="submit" busy={busy === "save"}>Save details</Button>
              </form>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
