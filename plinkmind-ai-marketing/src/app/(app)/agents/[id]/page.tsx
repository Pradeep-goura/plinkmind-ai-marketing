"use client";

import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { api, formatDate, isFinal, useApi } from "@/lib/client";
import { AgentToken, Button, Empty, ErrorBanner, Field, Input, Loading, Markdown, Notice, Panel, Select, StatusBadge, Tabs, Textarea, useToast } from "@/components/ui";
import { useAgents, WorkflowRun } from "@/components/workflow";

function AgentChat({ agentId, conversations, onChanged }: { agentId: string; conversations: any[]; onChanged: () => void }) {
  const [id, setId] = useState<string | null>(conversations[0]?.id ?? null);
  const { data, reload } = useApi<any>(id ? `/api/conversations/${id}` : null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [data, pending]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    const content = text;
    try {
      let conversation = id;
      if (!conversation) conversation = (await api("/api/conversations", { body: { agentId } })).id as string;
      setPending(content);
      setText("");
      await api(`/api/conversations/${conversation}`, { body: { content } });
      setId(conversation);
      await reload();
      onChanged();
    } catch (err) {
      setError(err);
      setText(content);
    } finally {
      setPending(null);
      setBusy(false);
    }
  }

  return (
    <Panel flush>
      <div className="flex flex-wrap gap-2 items-center px-4 pt-3">
        <Select aria-label="Conversation" className="max-w-xs" value={id ?? ""} onChange={(e) => setId(e.target.value || null)}>
          <option value="">New conversation</option>
          {conversations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </Select>
      </div>
      <div className="p-4 space-y-3 min-h-[260px] max-h-[56vh] overflow-y-auto" aria-live="polite">
        {!id && !pending && <p className="text-ink-2 text-sm">Ask this specialist directly. It can search the shared library.</p>}
        {data?.messages?.map((m: any) => (
          m.role === "user" ? <div key={m.id} className="ml-auto w-fit max-w-[85%] rounded-xl bg-ultra text-white px-3.5 py-2 whitespace-pre-wrap break-words">{m.content}</div>
          : m.role === "error" ? <ErrorBanner key={m.id} error={m.content} />
          : <div key={m.id} data-testid="assistant-message" className="rounded-xl bg-plane px-4 py-3"><Markdown>{m.content}</Markdown></div>
        ))}
        {pending && <div className="ml-auto w-fit max-w-[85%] rounded-xl bg-ultra text-white px-3.5 py-2 whitespace-pre-wrap">{pending}</div>}
        {pending && <p className="text-sm text-ink-3">Waiting for the reply</p>}
        <div ref={bottom} />
      </div>
      <form onSubmit={send} className="border-t border-line p-3 flex gap-2 items-end">
        <Textarea aria-label="Message" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write your message" />
        <Button type="submit" busy={busy} disabled={!text.trim()}>Send</Button>
      </form>
      {error ? <div className="px-3 pb-3"><ErrorBanner error={error} /></div> : null}
    </Panel>
  );
}

function AssignTask({ agentId, onChanged }: { agentId: string; onChanged: () => void }) {
  const agents = useAgents();
  const [form, setForm] = useState({ title: "", instructions: "" });
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/api/agents/${agentId}/assign`, { body: form });
      setWorkflowId(res.workflowId);
      setForm({ title: "", instructions: "" });
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Task name"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Instructions"><Textarea rows={5} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} /></Field>
        <ErrorBanner error={error} />
        <Button type="submit" busy={busy}>Assign task</Button>
      </form>
      {workflowId && <div className="mt-4"><WorkflowRun id={workflowId} agents={agents} onFinished={onChanged} /></div>}
    </Panel>
  );
}

function AgentHistory({ tasks }: { tasks: any[] }) {
  if (!tasks.length) return <Panel><Empty title="No tasks yet">Completed and running work will be listed here.</Empty></Panel>;
  return (
    <Panel flush>
      <ul className="divide-y divide-line">
        {tasks.map((t) => (
          <li key={t.id}>
            <Link href={`/collaboration?workflow=${t.workflowId}`} className="block px-4 sm:px-5 py-3 hover:bg-plane">
              <div className="flex justify-between gap-3">
                <span className="font-medium min-w-0 break-words">{t.title}</span>
                <StatusBadge status={t.status} />
              </div>
              {t.summary && <p className="text-sm text-ink-2 mt-0.5 line-clamp-2">{t.summary}</p>}
              {t.error && <p className="text-sm text-bad mt-0.5">{t.error}</p>}
              <p className="text-[13px] text-ink-3 mt-0.5">{formatDate(t.createdAt)}{t.tokensUsed ? `, ${t.tokensUsed.toLocaleString("en-IN")} tokens` : ""}{t.kind === "info_request" ? ", question from another agent" : ""}</p>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function AgentSettings({ agent, tools, categories, onSaved }: { agent: any; tools: string[]; categories: string[]; onSaved: () => void }) {
  const [form, setForm] = useState({ name: agent.name, role: agent.role, systemPrompt: agent.systemPrompt, tools: agent.tools as string[], resourceCategories: agent.resourceCategories as string[], enabled: agent.enabled as boolean });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/agents/${agent.id}`, { method: "PATCH", body: form });
      toast("Agent saved");
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel>
      {toastNode}
      <form onSubmit={save} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="What it does"><Input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} /></Field>
        </div>
        <Field label="Instructions"><Textarea rows={8} value={form.systemPrompt} onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })} /></Field>
        <fieldset>
          <legend className="text-[13px] font-semibold text-ink-2 mb-1">Tools it can use</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {tools.map((t) => (
              <label key={t} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={form.tools.includes(t)} onChange={() => setForm({ ...form, tools: toggle(form.tools, t) })} /> {t.replaceAll("_", " ")}</label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-[13px] font-semibold text-ink-2 mb-1">Library sections it can read</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {categories.map((c) => (
              <label key={c} className="flex items-center gap-1.5 text-sm capitalize"><input type="checkbox" checked={form.resourceCategories.includes(c)} onChange={() => setForm({ ...form, resourceCategories: toggle(form.resourceCategories, c) })} /> {c}</label>
            ))}
          </div>
        </fieldset>
        {!agent.isCommander && (
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={form.enabled} onChange={() => setForm({ ...form, enabled: !form.enabled })} /> This agent can receive tasks</label>
        )}
        <ErrorBanner error={error} />
        <Button type="submit" busy={busy}>Save agent</Button>
      </form>
    </Panel>
  );
}

export default function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, loading, reload } = useApi<any>(`/api/agents/${id}`, { poll: (d) => (d?.tasks?.some((t: any) => !isFinal(t.status)) ? 2500 : false) });
  const { data: meta } = useApi<any>("/api/agents");
  const [tab, setTab] = useState("chat");
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const { agent, tasks, conversations } = data;
  const active = tasks.filter((t: any) => t.status === "RUNNING" || t.status === "REVIEW").length;

  return (
    <>
      <Link href="/agents" className="text-sm font-semibold text-ultra hover:underline">All agents</Link>
      <header className="flex items-center gap-3.5 mt-2 mb-4">
        <AgentToken agent={agent} status={active ? "RUNNING" : undefined} size={52} />
        <div className="min-w-0">
          <h1 className="text-[26px] font-bold tracking-tight">{agent.name}</h1>
          <p className="text-ink-2">{agent.role}</p>
        </div>
      </header>
      {agent.isCommander && tab === "chat" ? (
        <Notice>The Commander has its own workspace. <Link href="/commander" className="underline font-semibold">Open the Marketing Commander</Link></Notice>
      ) : null}
      <Tabs value={tab} onChange={setTab} tabs={[...(agent.isCommander ? [] : [{ id: "chat", label: "Chat" }, { id: "assign", label: "Assign a task" }]), { id: "history", label: `Work history (${tasks.length})` }, { id: "settings", label: "Settings" }]} />
      {tab === "chat" && !agent.isCommander && <AgentChat agentId={id} conversations={conversations} onChanged={reload} />}
      {tab === "assign" && <AssignTask agentId={id} onChanged={reload} />}
      {(tab === "history" || (tab === "chat" && agent.isCommander)) && <AgentHistory tasks={tasks} />}
      {tab === "settings" && meta && <AgentSettings agent={agent} tools={meta.availableTools} categories={meta.categories} onSaved={reload} />}
    </>
  );
}
