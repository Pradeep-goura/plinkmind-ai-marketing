"use client";

import { Send, Plus } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Loading, Markdown, PageHeader, Select, Textarea } from "@/components/ui";
import { useAgents, useCampaignOptions, WorkflowRun } from "@/components/workflow";

const EXAMPLES = [
  "Create a 7-day Instagram and LinkedIn campaign about WebAR for real estate businesses in India.",
  "Create a 30-second Instagram Reel explaining how WebAR can help furniture retailers.",
  "Write a blog article comparing AR, VR and WebAR for education leaders.",
];

function CommanderChat() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("c");
  const { data: list, reload: reloadList } = useApi<any[]>("/api/conversations?agentId=commander");
  const agents = useAgents();
  const campaigns = useCampaignOptions();
  const { data: templates } = useApi<any[]>("/api/templates");
  const { data, reload, error: loadError } = useApi<any>(id ? `/api/conversations/${id}` : null, {
    poll: (d) => (d?.workflows?.some((w: any) => ["PENDING", "RUNNING"].includes(w.status)) || awaiting.current ? 1500 : false),
  });
  const awaiting = useRef(false);
  const [text, setText] = useState(() => params.get("prompt") ?? "");
  const [templateId, setTemplateId] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const count = data?.messages?.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
    if (count && data.messages[count - 1].role !== "user") awaiting.current = false;
  }, [count, data]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      let conversationId = id;
      if (!conversationId) conversationId = (await api("/api/conversations", { body: { agentId: "commander" } })).id;
      await api(`/api/conversations/${conversationId}`, { body: { content: text, templateId: templateId || undefined, campaignId: campaignId || undefined } });
      awaiting.current = true;
      setText("");
      setTemplateId("");
      if (conversationId !== id) router.replace(`/commander?c=${conversationId}`);
      else await reload();
      reloadList();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const items = data?.messages ?? [];
  const shownWorkflows = new Set<string>();

  return (
    <>
      <PageHeader title="Marketing Commander" description="Describe the outcome you want. The Commander plans the work, assigns the specialists, checks the results and returns one package." />
      <div className="grid lg:grid-cols-[220px_1fr] gap-4 items-start">
        <aside className="hidden lg:block">
          <Button variant="secondary" className="w-full mb-2" onClick={() => router.push("/commander")}><Plus size={15} aria-hidden /> New conversation</Button>
          <ul className="space-y-0.5">
            {list?.map((c) => (
              <li key={c.id}>
                <button onClick={() => router.push(`/commander?c=${c.id}`)} className={`w-full text-left rounded-lg px-2.5 py-1.5 text-sm hover:bg-plane-2 ${c.id === id ? "bg-plane-2 font-semibold" : "text-ink-2"}`}>
                  <span className="block truncate">{c.title}</span>
                  <span className="text-xs text-ink-3">{formatDate(c.updatedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <div className="bg-surface border border-line rounded-2xl flex flex-col min-w-0">
          <div className="p-4 sm:p-5 space-y-4 min-h-[300px]" aria-live="polite">
            <ErrorBanner error={loadError} />
            {!id && (
              <div>
                <p className="font-display text-xl font-bold mb-3">What should the team work on?</p>
                <ul className="space-y-1.5">
                  {EXAMPLES.map((ex) => (
                    <li key={ex}><button onClick={() => setText(ex)} className="text-left w-full rounded-lg border border-line px-3 py-2 text-sm hover:border-ultra hover:bg-ultra-soft">{ex}</button></li>
                  ))}
                </ul>
              </div>
            )}
            {items.map((m: any) => {
              const wf = m.workflowId && !shownWorkflows.has(m.workflowId) && m.role === "user" ? m.workflowId : null;
              if (wf) shownWorkflows.add(wf);
              return (
                <div key={m.id} className="space-y-2">
                  {m.role === "user" && <div className="ml-auto w-fit max-w-[85%] rounded-xl bg-ultra text-white px-3.5 py-2 whitespace-pre-wrap break-words">{m.content}</div>}
                  {m.role === "assistant" && <div data-testid="assistant-message" className="rounded-xl bg-plane px-4 py-3 max-w-full"><Markdown>{m.content}</Markdown></div>}
                  {m.role === "error" && <ErrorBanner error={m.content} />}
                  {wf && <WorkflowRun id={wf} agents={agents} onFinished={() => reload()} />}
                </div>
              );
            })}
            <div ref={bottom} />
          </div>

          <form onSubmit={send} className="border-t border-line p-3 sm:p-4 space-y-2.5">
            <ErrorBanner error={error} />
            <Textarea aria-label="Your objective" rows={3} value={text} placeholder="Example: Create a complete Instagram campaign about WebAR for real estate businesses." onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }} />
            <div className="flex flex-wrap items-end gap-2">
              <Field label="How to plan" className="w-full sm:w-56">
                <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  <option value="">Commander decides</option>
                  {templates?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </Field>
              <Field label="Campaign" className="w-full sm:w-56">
                <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                  <option value="">No campaign</option>
                  {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Button type="submit" busy={busy} className="ml-auto" disabled={!text.trim()}><Send size={15} aria-hidden /> Send to Commander</Button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

export default function CommanderPage() {
  return <Suspense fallback={<Loading />}><CommanderChat /></Suspense>;
}
