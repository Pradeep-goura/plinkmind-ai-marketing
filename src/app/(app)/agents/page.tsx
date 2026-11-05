"use client";

import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { AgentToken, Button, ErrorBanner, Field, Input, Loading, PageHeader, Panel, Textarea } from "@/components/ui";

export default function AgentsPage() {
  const { data, error, loading, reload } = useApi<any>("/api/agents", { poll: 5000 });
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", role: "", systemPrompt: "" });
  const [formError, setFormError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      await api("/api/agents", { body: form });
      setForm({ name: "", role: "", systemPrompt: "" });
      setAdding(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title="AI Agents"
        description="Each specialist has its own role, tools and library access. They share one AI model, which you choose in Settings."
        action={<Button variant="secondary" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add an agent"}</Button>}
      />
      {adding && (
        <Panel title="New specialist" className="mb-4">
          <form onSubmit={add} className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="PR Specialist" /></Field>
              <Field label="What it does"><Input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="Press notes and media outreach plans" /></Field>
            </div>
            <Field label="Instructions"><Textarea rows={4} value={form.systemPrompt} onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })} placeholder="You are the PR specialist. Write..." /></Field>
            <ErrorBanner error={formError} />
            <Button type="submit" busy={busy}>Add agent</Button>
          </form>
        </Panel>
      )}
      <ul className="bg-surface border border-line rounded-2xl divide-y divide-line overflow-hidden">
        {data.agents.map((a: any) => {
          const c = a.taskCounts;
          const active = (c.RUNNING ?? 0) + (c.REVIEW ?? 0);
          return (
            <li key={a.id}>
              <Link href={`/agents/${a.id}`} className="flex items-center gap-3.5 px-4 sm:px-5 py-3 hover:bg-plane transition-colors">
                <AgentToken agent={a} status={active ? "RUNNING" : undefined} size={38} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{a.name}{!a.enabled && <span className="ml-2 text-xs font-medium text-bad">Turned off</span>}</p>
                  <p className="text-sm text-ink-2 truncate">{a.role}</p>
                </div>
                <p className="text-[13px] text-ink-3 text-right whitespace-nowrap hidden sm:block">
                  {active > 0 && <span className="text-ultra font-semibold block">{active} working now</span>}
                  {c.COMPLETED ?? 0} completed{c.FAILED ? <span className="text-bad"> and {c.FAILED} failed</span> : null}
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
