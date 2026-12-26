"use client";

import { useState } from "react";
import { api, formatDate, showToast, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Loading, Panel } from "@/components/ui";

type Trash = { keepDays: number; items: { id: string; kind: string; label: string; createdAt: string }[] };

/** Everything deleted in the last 30 days, each with a way back. */
export function TrashList() {
  const { data, error, loading, reload } = useApi<Trash>("/api/trash");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!data) return null;

  async function restore(id: string, label: string) {
    setBusy(id);
    setProblem(null);
    try {
      await api(`/api/trash/${id}`, { method: "POST" });
      showToast(`${label} is back`);
      await reload();
    } catch (err) {
      setProblem(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel title="Recently deleted" flush>
      <p className="px-4 sm:px-5 pb-3 text-sm text-ink-2">Deleted things can be put back for {data.keepDays} days. After that they are gone for good.</p>
      {problem ? <div className="px-4 pb-3"><ErrorBanner error={problem} /></div> : null}
      {!data.items.length ? <Empty title="Nothing deleted" /> : (
        <ul className="divide-y divide-line border-t border-line text-sm">
          {data.items.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 px-4 sm:px-5 py-2.5">
              <span className="min-w-0 break-words"><span className="font-medium">{t.label}</span><span className="block text-[13px] text-ink-3">{t.kind}, deleted {formatDate(t.createdAt)}</span></span>
              <Button small variant="secondary" busy={busy === t.id} onClick={() => restore(t.id, t.label)}>Restore</Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
