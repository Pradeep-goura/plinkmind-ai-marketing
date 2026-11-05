"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, formatDate, isFinal, useApi } from "@/lib/client";
import { AgentToken, Button, Empty, ErrorBanner, Field, Loading, PageHeader, Panel, Select, StatusBadge } from "@/components/ui";
import { useAgents } from "@/components/workflow";

function TasksView() {
  const initial = useSearchParams().get("status") ?? "";
  const [status, setStatus] = useState(initial);
  const [agentId, setAgentId] = useState("");
  const query = new URLSearchParams({ ...(status && { status }), ...(agentId && { agentId }) }).toString();
  const { data, error, loading, reload } = useApi<any[]>(`/api/tasks${query ? `?${query}` : ""}`, { poll: 3000 });
  const agents = useAgents();
  const [actionError, setActionError] = useState<unknown>(null);

  async function act(workflowId: string, action: string) {
    setActionError(null);
    try {
      await api(`/api/workflows/${workflowId}`, { body: { action } });
      reload();
    } catch (err) {
      setActionError(err);
    }
  }

  return (
    <>
      <PageHeader title="Task Manager" description="Every task, who owns it and where it stands. Retry continues from the failed step and keeps finished work." />
      <div className="flex flex-wrap gap-3 mb-4">
        <Field label="Status" className="w-44">
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {[["PENDING", "Waiting"], ["RUNNING", "Running"], ["REVIEW", "In review"], ["COMPLETED", "Completed"], ["FAILED", "Failed"], ["CANCELLED", "Cancelled"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Agent" className="w-60">
          <Select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">All agents</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
      </div>
      <div className="mb-3"><ErrorBanner error={actionError} /></div>
      {loading && !data ? <Loading /> : error && !data ? <ErrorBanner error={error} onRetry={reload} /> : !data?.length ? (
        <Panel><Empty title={query ? "No tasks match these filters" : "No tasks yet"}>{query ? "Change the filters to see more." : "Tasks appear when the Commander or a studio starts work."}</Empty></Panel>
      ) : (
        <Panel flush>
          <ul className="divide-y divide-line">
            {data.map((t) => (
              <li key={t.id} className="px-4 sm:px-5 py-3 flex gap-3 items-start">
                <AgentToken agent={agents.find((a) => a.id === t.agentId)} status={t.status} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap gap-x-2 items-center">
                    <p className="font-semibold break-words min-w-0">{t.title}</p>
                    <StatusBadge status={t.status} />
                  </div>
                  <p className="text-[13px] text-ink-3">
                    <Link href={`/collaboration?workflow=${t.workflowId}`} className="text-ultra hover:underline">{t.workflowTitle}</Link>
                    {`, ${formatDate(t.createdAt)}`}
                    {t.tokensUsed > 0 && `, ${t.tokensUsed.toLocaleString("en-IN")} tokens`}
                    {t.revisionCount > 0 && `, ${t.revisionCount} revision`}
                  </p>
                  {t.error && <p className="text-sm text-bad mt-1 break-words">{t.error}</p>}
                </div>
                {(t.workflowStatus === "FAILED" || t.workflowStatus === "CANCELLED") && t.status !== "COMPLETED" && <Button small variant="secondary" onClick={() => act(t.workflowId, "retry")}>Retry</Button>}
                {!isFinal(t.workflowStatus) && !isFinal(t.status) && <Button small variant="ghost" onClick={() => act(t.workflowId, "cancel")}>Cancel</Button>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

export default function TasksPage() {
  return <Suspense fallback={<Loading />}><TasksView /></Suspense>;
}
