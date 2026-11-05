"use client";

import Link from "next/link";
import { useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, ErrorBanner, Loading, Notice, PageHeader, Panel, StatusBadge } from "@/components/ui";

export default function IntegrationsPage() {
  const { data, error, loading, reload } = useApi<any[]>("/api/integrations");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testError, setTestError] = useState<unknown>(null);

  async function test(id: string) {
    setBusy(true);
    setTestError(null);
    setResult(null);
    try {
      setResult(await api("/api/integrations", { body: { id } }));
      reload();
    } catch (err) {
      setTestError(err);
    } finally {
      setBusy(false);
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
                      {i.lastTest && <p className={`text-[13px] mt-0.5 ${i.lastTest.ok ? "text-good" : "text-bad"}`}>Last test, {formatDate(i.lastTest.at)}: {i.lastTest.message}</p>}
                    </div>
                    {i.testable && <Button small variant="secondary" busy={busy} onClick={() => test(i.id)}>Test connection</Button>}
                  </div>
                  {i.id === "llm" && result && <div className="mt-2"><Notice tone={result.ok ? "good" : "warn"}>{result.message}</Notice></div>}
                  {i.id === "llm" && <div className="mt-2 empty:hidden"><ErrorBanner error={testError} /></div>}
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  );
}
