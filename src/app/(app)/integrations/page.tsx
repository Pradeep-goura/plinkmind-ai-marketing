"use client";

import Link from "next/link";
import { useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, ErrorBanner, Loading, Notice, PageHeader, Panel, StatusBadge } from "@/components/ui";

export default function IntegrationsPage() {
  const { data, error, loading, reload } = useApi<any[]>("/api/integrations");
  const [busy, setBusy] = useState<string | null>(null);
  // Which line was tested, so its answer is shown under that line.
  const [tested, setTested] = useState<{ id: string; result?: { ok: boolean; message: string }; error?: unknown } | null>(null);

  async function test(id: string) {
    setBusy(id);
    setTested(null);
    try {
      setTested({ id, result: await api("/api/integrations", { body: { id } }) });
      reload();
    } catch (error) {
      setTested({ id, error });
    } finally {
      setBusy(null);
    }
  }
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const groups = [...new Set(data!.map((i) => i.group))];

  return (
    <>
      <PageHeader title="Integrations" description="What is connected, and how. A service shows as connected only after it has been confirmed." action={<Link href="/settings"><Button variant="secondary">Add keys in Settings</Button></Link>} />
      <div className="space-y-4">
        {groups.map((group) => (
          <Panel key={group} title={group} flush>
            <ul className="divide-y divide-line border-t border-line">
              {data!.filter((i) => i.group === group).map((i) => (
                <li key={i.id} className="px-4 sm:px-5 py-3">
                  <div className="flex justify-between gap-3 items-start flex-wrap">
                    <div className="min-w-0 flex-1 basis-64">
                      <p className="font-semibold flex items-center gap-2 flex-wrap">{i.name} <StatusBadge status={i.status} /></p>
                      <p className="text-sm text-ink-2 mt-0.5">{i.detail}</p>
                      <p className="text-[13px] text-ink-3 mt-0.5">Cost: {i.cost}</p>
                      {i.lastTest && tested?.id !== i.id && <p className={`text-[13px] mt-0.5 ${i.lastTest.ok ? "text-good" : "text-bad"}`}>Last test, {formatDate(i.lastTest.at)}: {i.lastTest.message}</p>}
                    </div>
                    {i.testable && <Button small variant="secondary" busy={busy === i.id} disabled={busy !== null} onClick={() => test(i.id)}>Test connection</Button>}
                  </div>
                  <div className="mt-2 empty:hidden" aria-live="polite">
                    {busy === i.id && <p className="text-sm text-ink-2">Testing. This can take up to a minute.</p>}
                    {tested && tested.id === i.id && (tested.result ? <Notice tone={tested.result.ok ? "good" : "warn"}>{tested.result.message}</Notice> : <ErrorBanner error={tested.error} />)}
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  );
}
