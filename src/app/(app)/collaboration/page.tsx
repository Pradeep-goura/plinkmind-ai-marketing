"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { api, formatDate, isFinal, useApi } from "@/lib/client";
import { AgentToken, Button, Empty, ErrorBanner, Loading, Markdown, Notice, PageHeader, Panel, RelayTrack, Select, StatusBadge, Tabs, TrustBadge, type AgentLite } from "@/components/ui";

const MESSAGE_LABELS: Record<string, string> = {
  TASK_ASSIGNED: "Task assigned",
  HANDOFF: "Results handed over",
  INFO_REQUEST: "Question",
  INFO_RESPONSE: "Answer",
  REVIEW_REQUEST: "Review requested",
  REVISION_REQUEST: "Revision requested",
  TASK_RESULT: "Result delivered",
  CONSOLIDATED: "Package consolidated",
  ERROR: "Error reported",
};

/** Draws the real task graph. Columns follow dependency depth, and edges show actual handoffs. */
function TaskGraph({ tasks, dependencies, agents, selected, onSelect }: { tasks: any[]; dependencies: any[]; agents: AgentLite[]; selected: string | null; onSelect: (id: string) => void }) {
  const layout = useMemo(() => {
    const depth = new Map<string, number>();
    const parents = (id: string) => dependencies.filter((d) => d.taskId === id).map((d) => d.dependsOnTaskId);
    const getDepth = (id: string): number => {
      if (depth.has(id)) return depth.get(id)!;
      const p = parents(id);
      const value = p.length ? Math.max(...p.map(getDepth)) + 1 : 0;
      depth.set(id, value);
      return value;
    };
    tasks.forEach((t) => {
      if (t.kind === "info_request" && t.parentTaskId) depth.set(t.id, getDepth(t.parentTaskId) + 0.5);
      else getDepth(t.id);
    });
    const columns = [...new Set(tasks.map((t) => depth.get(t.id)!))].sort((a, b) => a - b);
    const nodeW = 196, nodeH = 64, gapX = 44, gapY = 14, pad = 6;
    const pos = new Map<string, { x: number; y: number }>();
    let maxRows = 1;
    columns.forEach((col, ci) => {
      const inCol = tasks.filter((t) => depth.get(t.id) === col);
      maxRows = Math.max(maxRows, inCol.length);
      inCol.forEach((t, ri) => pos.set(t.id, { x: pad + ci * (nodeW + gapX), y: pad + ri * (nodeH + gapY) }));
    });
    return { pos, nodeW, nodeH, width: pad * 2 + columns.length * nodeW + (columns.length - 1) * gapX, height: pad * 2 + maxRows * nodeH + (maxRows - 1) * gapY };
  }, [tasks, dependencies]);

  const edge = (from: string, to: string, status: string, dashed: boolean, key: string) => {
    const a = layout.pos.get(from), b = layout.pos.get(to);
    if (!a || !b) return null;
    const x1 = a.x + layout.nodeW, y1 = a.y + layout.nodeH / 2, x2 = b.x, y2 = b.y + layout.nodeH / 2;
    const mid = (x1 + x2) / 2;
    return <path key={key} d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`} fill="none" stroke={status === "COMPLETED" ? "var(--good)" : "var(--line)"} strokeWidth={2} strokeDasharray={dashed ? "5 4" : undefined} />;
  };

  return (
    <div className="overflow-x-auto pb-1" data-testid="task-graph">
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        <svg aria-hidden className="absolute inset-0" width={layout.width} height={layout.height}>
          {dependencies.map((d) => edge(d.dependsOnTaskId, d.taskId, tasks.find((t) => t.id === d.dependsOnTaskId)?.status, false, `${d.taskId}-${d.dependsOnTaskId}`))}
          {tasks.filter((t) => t.parentTaskId).map((t) => edge(t.parentTaskId, t.id, t.status, true, t.id))}
        </svg>
        {tasks.map((t) => {
          const p = layout.pos.get(t.id)!;
          const agent = agents.find((a) => a.id === t.agentId);
          return (
            <button key={t.id} onClick={() => onSelect(t.id)} aria-pressed={selected === t.id} className={`absolute text-left bg-surface rounded-xl border px-2.5 py-2 flex items-center gap-2.5 hover:border-ultra ${selected === t.id ? "border-ultra ring-1 ring-ultra" : "border-line"}`} style={{ left: p.x, top: p.y, width: layout.nodeW, height: layout.nodeH }}>
              <AgentToken agent={agent} status={t.status} size={32} />
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold leading-tight line-clamp-2">{t.title}</span>
                <span className="block text-xs text-ink-3 truncate">{t.status === "PENDING" ? "Waiting" : t.status === "RUNNING" ? "Running" : t.status === "REVIEW" ? "In review" : t.status === "COMPLETED" ? "Completed" : t.status === "FAILED" ? "Failed" : "Cancelled"}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TaskDetail({ task, agents }: { task: any; agents: AgentLite[] }) {
  const out = task.output;
  const agent = agents.find((a) => a.id === task.agentId);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <AgentToken agent={agent} size={26} />
        <p className="font-semibold">{agent?.name}</p>
        <StatusBadge status={task.status} />
        <span className="text-[13px] text-ink-3">{task.attempts} attempt{task.attempts === 1 ? "" : "s"}{task.revisionCount ? `, ${task.revisionCount} revision` : ""}, {task.tokensUsed.toLocaleString("en-IN")} tokens</span>
      </div>
      <div className="text-sm"><p className="font-semibold text-ink-2">Instructions</p><p className="whitespace-pre-wrap break-words">{task.instructions}</p></div>
      {task.error && <ErrorBanner error={task.error} />}
      {task.reviewNotes && <Notice>{task.reviewNotes}</Notice>}
      {!out && !task.error && <p className="text-sm text-ink-3">No output yet.</p>}
      {out && (
        <>
          <div className="text-sm"><p className="font-semibold text-ink-2">Summary</p><p>{out.summary}</p></div>
          {out.body_markdown && <div className="rounded-lg bg-plane p-3 text-sm max-h-96 overflow-y-auto"><Markdown>{out.body_markdown}</Markdown></div>}
          {out.deliverables?.length > 0 && <p className="text-sm text-ink-2">{out.deliverables.length} deliverable{out.deliverables.length === 1 ? "" : "s"} produced.</p>}
          {out.evidence?.length > 0 && (
            <div className="text-sm">
              <p className="font-semibold text-ink-2 mb-1">Evidence</p>
              <ul className="space-y-1">
                {out.evidence.map((e: any, i: number) => (
                  <li key={i} className="flex gap-2 items-baseline flex-wrap">
                    <span className={`text-xs font-semibold rounded px-1.5 py-0.5 ${e.status === "assumption" ? "bg-warn-soft text-warn" : e.status === "verified" ? "bg-good-soft text-good" : "bg-ultra-soft text-ultra-dark"}`}>{e.status === "assumption" ? "Assumption" : e.status === "verified" ? "Verified" : "External source"}</span>
                    <span className="min-w-0 break-words">{e.claim}{e.source ? <span className="text-ink-3"> ({e.source})</span> : null}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {out.open_questions?.length > 0 && <div className="text-sm"><p className="font-semibold text-ink-2">Questions to confirm</p><ul className="list-disc pl-5">{out.open_questions.map((q: string, i: number) => <li key={i}>{q}</li>)}</ul></div>}
        </>
      )}
    </div>
  );
}

function CollaborationView() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: list, error: listError, loading } = useApi<any[]>("/api/workflows", { poll: 5000 });
  const { data: agentData } = useApi<any>("/api/agents");
  const agents: AgentLite[] = agentData?.agents ?? [];
  const id = params.get("workflow") ?? list?.[0]?.id ?? null;
  const { data, error, reload } = useApi<any>(id ? `/api/workflows/${id}` : null, { poll: (d) => (d && isFinal(d.workflow.status) ? false : 1500) });
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState("messages");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  async function act(action: string) {
    setBusy(true);
    setActionError(null);
    try {
      await api(`/api/workflows/${id}`, { body: { action } });
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !list) return <Loading />;
  if (listError && !list) return <ErrorBanner error={listError} />;
  if (!list?.length) {
    return (
      <>
        <PageHeader title="Agent Collaboration" description="See which agents are working, what they pass to each other and what is waiting." />
        <Panel><Empty title="No workflows yet" action={<Link href="/commander"><Button>Give the Commander a task</Button></Link>}>This view shows only real system events, so it stays empty until the team has work.</Empty></Panel>
      </>
    );
  }
  const wf = data?.workflow;
  const nameOf = (agentId: string) => (agentId === "user" ? "You" : agents.find((a) => a.id === agentId)?.name ?? agentId);
  const task = data?.tasks?.find((t: any) => t.id === selected);
  const waiting = data?.tasks?.filter((t: any) => t.status === "PENDING").map((t: any) => {
    const deps = data.dependencies.filter((d: any) => d.taskId === t.id).map((d: any) => data.tasks.find((x: any) => x.id === d.dependsOnTaskId)).filter((x: any) => x && x.status !== "COMPLETED");
    return { task: t, deps };
  }) ?? [];

  return (
    <>
      <PageHeader title="Agent Collaboration" description="Every message and handoff below is recorded by the system as it happens." />
      <div className="mb-4 max-w-xl">
        <Select aria-label="Workflow" value={id ?? ""} onChange={(e) => { setSelected(null); router.replace(`/collaboration?workflow=${e.target.value}`); }}>
          {list.map((w) => <option key={w.id} value={w.id}>{w.title} ({w.status.toLowerCase()})</option>)}
        </Select>
      </div>
      <ErrorBanner error={error} />
      {!data ? <Loading /> : (
        <div className="space-y-4">
          <Panel
            title={<span className="flex items-center gap-2.5 flex-wrap">{wf.title} <StatusBadge status={wf.status} /></span>}
            action={
              <div className="flex gap-2 items-center">
                <span className="text-[13px] text-ink-3">{wf.tokensUsed.toLocaleString("en-IN")} tokens</span>
                {!isFinal(wf.status) && <Button small variant="secondary" busy={busy} onClick={() => act("cancel")}>Cancel</Button>}
                {(wf.status === "FAILED" || wf.status === "CANCELLED") && <Button small busy={busy} onClick={() => act("retry")}>Retry</Button>}
              </div>
            }
          >
            <p className="text-sm text-ink-2 mb-3 whitespace-pre-wrap line-clamp-3">{wf.objective}</p>
            {wf.error && <div className="mb-3"><ErrorBanner error={wf.error} /></div>}
            <ErrorBanner error={actionError} />
            {data.tasks.length ? <TaskGraph tasks={data.tasks} dependencies={data.dependencies} agents={agents} selected={selected} onSelect={setSelected} /> : <RelayTrack steps={[]} agents={agents} />}
            {task && <div className="border-t border-line mt-4 pt-4"><TaskDetail task={task} agents={agents} /></div>}
            {!task && data.tasks.length > 0 && <p className="text-[13px] text-ink-3 mt-2">Select a task to see its instructions, output and evidence.</p>}
          </Panel>

          <div className="grid lg:grid-cols-[1.5fr_1fr] gap-4 items-start">
            <Panel>
              <Tabs value={tab} onChange={setTab} tabs={[{ id: "messages", label: `Messages (${data.messages.length})` }, { id: "log", label: `Execution log (${data.logs.length})` }, ...(wf.finalOutput ? [{ id: "final", label: "Final package" }] : [])]} />
              {tab === "messages" && (data.messages.length === 0 ? <p className="text-sm text-ink-2">No messages yet.</p> : (
                <ol className="space-y-3" data-testid="agent-messages">
                  {data.messages.map((m: any) => (
                    <li key={m.id} className="text-sm">
                      <p className="flex flex-wrap gap-x-1.5 items-baseline">
                        <span className="font-semibold">{nameOf(m.fromAgentId)}</span>
                        <span className="text-ink-3">to</span>
                        <span className="font-semibold">{nameOf(m.toAgentId)}</span>
                        <span className={`text-xs font-semibold ${m.type === "ERROR" ? "text-bad" : m.type === "REVISION_REQUEST" ? "text-warn" : "text-ultra"}`}>{MESSAGE_LABELS[m.type] ?? m.type}</span>
                        <time className="text-xs text-ink-3 ml-auto">{formatDate(m.createdAt)}</time>
                      </p>
                      {m.body && <p className="text-ink-2 line-clamp-3 break-words whitespace-pre-wrap">{m.body}</p>}
                    </li>
                  ))}
                </ol>
              ))}
              {tab === "log" && (
                <ol className="space-y-1.5 text-sm">
                  {data.logs.map((l: any) => (
                    <li key={l.id} className="flex gap-2 justify-between">
                      <span className="min-w-0 break-words"><span className={l.level === "error" ? "text-bad font-semibold" : l.level === "warn" ? "text-warn font-semibold" : "font-medium"}>{l.action}</span>{l.detail ? <span className="text-ink-2">: {l.detail}</span> : null}</span>
                      <time className="text-xs text-ink-3 whitespace-nowrap">{formatDate(l.createdAt)}</time>
                    </li>
                  ))}
                </ol>
              )}
              {tab === "final" && <Markdown>{wf.finalOutput}</Markdown>}
            </Panel>

            <div className="space-y-4 min-w-0">
              {waiting.length > 0 && (
                <Panel title="Waiting for">
                  <ul className="space-y-1.5 text-sm">
                    {waiting.map(({ task: t, deps }: any) => (
                      <li key={t.id}><span className="font-medium">{t.title}</span>{deps.length ? <span className="text-ink-2"> needs {deps.map((d: any) => d.title).join(", ")}</span> : <span className="text-ink-2"> is next in line</span>}</li>
                    ))}
                  </ul>
                </Panel>
              )}
              {wf.conflicts?.length > 0 && <Panel title="Conflicts resolved"><ul className="list-disc pl-5 text-sm space-y-1">{wf.conflicts.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></Panel>}
              <Panel title="Ready for review">
                {data.content.length === 0 ? <p className="text-sm text-ink-2">Content appears here when the workflow finishes.</p> : (
                  <ul className="space-y-1 text-sm">{data.content.map((c: any) => <li key={c.id} className="flex justify-between gap-2"><Link className="text-ultra hover:underline min-w-0 truncate" href={`/content/${c.id}`}>{c.title}</Link><StatusBadge status={c.approvalStatus} /></li>)}</ul>
                )}
              </Panel>
              <Panel title="Shared with the library">
                {data.resources.length === 0 ? <p className="text-sm text-ink-2">Completed task results are saved here for later work.</p> : (
                  <ul className="space-y-2 text-sm">{data.resources.map((r: any) => <li key={r.id}><Link className="text-ultra hover:underline block truncate" href={`/resources/${r.id}`}>{r.title}</Link><TrustBadge level={r.trustLevel} /></li>)}</ul>
                )}
              </Panel>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function CollaborationPage() {
  return <Suspense fallback={<Loading />}><CollaborationView /></Suspense>;
}
