"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, isFinal, useApi } from "@/lib/client";
import { Button, ErrorBanner, RelayTrack, StatusBadge, type AgentLite } from "./ui";

export function useAgents(): AgentLite[] {
  const { data } = useApi<{ agents: AgentLite[] }>("/api/agents");
  return data?.agents ?? [];
}

export type WorkflowDetail = {
  workflow: { id: string; title: string; status: string; error: string | null; finalSummary: string | null; finalOutput: string | null; tokensUsed: number; conflicts: string[] };
  tasks: { id: string; agentId: string; title: string; status: string; error: string | null; kind: string; output: any }[];
  content: { id: string; title: string; contentType: string; platform: string; approvalStatus: string }[];
};

/** Follows a workflow until it stops. Shows real progress, with Cancel and Retry. */
export function WorkflowRun({ id, agents, onFinished }: { id: string; agents: AgentLite[]; onFinished?: (d: WorkflowDetail) => void }) {
  const { data, error, reload } = useApi<WorkflowDetail>(`/api/workflows/${id}`, { poll: (d) => (isFinal(d?.workflow.status) ? false : 1500) });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const finishedFor = useRef<string | null>(null);

  useEffect(() => {
    if (data && data.workflow.status === "COMPLETED" && finishedFor.current !== id) {
      finishedFor.current = id;
      onFinished?.(data);
    }
  }, [data, id, onFinished]);

  if (error && !data) {
    // A direct answer removes the workflow, so a 404 only means there is nothing to follow.
    return null;
  }
  if (!data) return null;
  const { workflow, tasks } = data;
  const steps = tasks.filter((t) => t.kind === "step");
  const running = !isFinal(workflow.status);

  async function act(action: "cancel" | "retry") {
    setBusy(true);
    setActionError(null);
    try {
      await api(`/api/workflows/${id}`, { method: "POST", body: { action } });
      finishedFor.current = null;
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-surface p-3 space-y-2.5" data-testid="workflow-run" data-status={workflow.status}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="font-semibold min-w-0 break-words">{workflow.title}</p>
        <StatusBadge status={workflow.status} />
      </div>
      <RelayTrack steps={steps.map((s) => ({ agentId: s.agentId, status: s.status, title: s.title }))} agents={agents} />
      {steps.filter((s) => s.status === "RUNNING" || s.status === "REVIEW").map((s) => (
        <p key={s.id} className="text-sm text-ink-2">{agents.find((a) => a.id === s.agentId)?.name}: {s.title}{s.status === "REVIEW" ? " (Commander is reviewing)" : ""}</p>
      ))}
      {workflow.status === "FAILED" && <ErrorBanner error={workflow.error ?? "The workflow failed."} />}
      <ErrorBanner error={actionError} />
      <div className="flex items-center gap-2 flex-wrap">
        {running && <Button small variant="secondary" busy={busy} onClick={() => act("cancel")}>Cancel</Button>}
        {(workflow.status === "FAILED" || workflow.status === "CANCELLED") && <Button small busy={busy} onClick={() => act("retry")}>Retry</Button>}
        <Link href={`/collaboration?workflow=${id}`} className="text-sm font-semibold text-ultra hover:underline">See how the agents worked</Link>
        {workflow.tokensUsed > 0 && <span className="text-[13px] text-ink-3 ml-auto">{workflow.tokensUsed.toLocaleString("en-IN")} tokens used</span>}
      </div>
      {data.content.length > 0 && (
        <div className="border-t border-line pt-2">
          <p className="text-[13px] font-semibold text-ink-2 mb-1">Saved to Content Studio as drafts</p>
          <ul className="space-y-0.5">
            {data.content.map((c) => (
              <li key={c.id}><Link href={`/content/${c.id}`} className="text-sm text-ultra hover:underline break-words">{c.title}</Link></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function useCampaignOptions() {
  const { data } = useApi<{ id: string; name: string }[]>("/api/campaigns");
  return data ?? [];
}
