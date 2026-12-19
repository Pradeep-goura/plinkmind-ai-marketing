"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { formatDate, useApi } from "@/lib/client";
import { shouldOpenSetup, type SetupData } from "@/lib/setup-client";
import { Button, Empty, ErrorBanner, Loading, Notice, PageHeader, Panel, RelayTrack, StatusBadge } from "@/components/ui";

export default function DashboardPage() {
  const { data, error, loading, reload } = useApi<any>("/api/dashboard", { poll: 4000 });
  const setup = useApi<SetupData>("/api/setup");
  const router = useRouter();
  const openSetup = shouldOpenSetup(setup.data);
  // A new workspace starts on the setup checklist until its company and AI provider are added. The owner never does.
  useEffect(() => {
    if (openSetup) router.replace("/setup");
  }, [openSetup, router]);
  if (openSetup || (loading && !data)) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const running = (data.tasks.RUNNING ?? 0) + (data.tasks.REVIEW ?? 0);
  const usagePct = Math.min(100, (data.tokensToday / data.dailyTokenLimit) * 100);
  const facts = [
    ["Tasks running", running, "/tasks"],
    ["Tasks waiting", data.tasks.PENDING ?? 0, "/tasks"],
    ["Tasks failed", data.tasks.FAILED ?? 0, "/tasks?status=FAILED"],
    ["Content items", data.counts.content, "/content"],
    ["Open campaigns", data.counts.campaigns, "/campaigns"],
    ["Library resources", data.counts.resources, "/resources"],
  ];

  return (
    <>
      <PageHeader title="Dashboard" description="What your marketing team is doing now, and what needs you." action={<Link href="/commander"><Button>Give the Commander a task</Button></Link>} />

      {data.llmProblem && (
        <div className="mb-4">
          <Notice tone="warn">
            <strong>Connect an AI provider to start.</strong> {data.llmProblem} <Link href="/settings" className="underline font-semibold">Open Settings</Link>. Gemini, Groq and Ollama have free options.
          </Notice>
        </div>
      )}

      <dl className="grid grid-cols-3 lg:grid-cols-6 bg-surface border border-line rounded-2xl mb-4 divide-x divide-line overflow-hidden max-lg:[&>a:nth-child(4)]:border-l-0 max-lg:[&>a:nth-child(n+4)]:border-t max-lg:[&>a:nth-child(n+4)]:border-line">
        {facts.map(([label, value, href]) => (
          <Link key={label as string} href={href as string} className="block px-3 sm:px-4 py-3 hover:bg-plane transition-colors">
            <dd className="font-display text-[26px] font-bold leading-none">{value as number}</dd>
            <dt className="text-[13px] text-ink-2 mt-1 leading-tight">{label as string}</dt>
          </Link>
        ))}
      </dl>

      <div className="grid lg:grid-cols-[1.65fr_1fr] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <Panel title="Recent workflows" flush action={<Link href="/collaboration" className="text-sm font-semibold text-ultra hover:underline">Open collaboration view</Link>}>
            {data.workflows.length === 0 ? (
              <Empty title="No work yet" action={<Link href="/commander"><Button variant="secondary">Open the Commander</Button></Link>}>Give the Commander an objective, and each agent&apos;s real progress will appear here.</Empty>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {data.workflows.map((w: any) => (
                  <li key={w.id}>
                    <Link href={`/collaboration?workflow=${w.id}`} className="block px-4 sm:px-5 py-3 hover:bg-plane transition-colors">
                      <div className="flex items-center justify-between gap-3 mb-1.5">
                        <span className="font-semibold truncate">{w.title}</span>
                        <StatusBadge status={w.status} />
                      </div>
                      <RelayTrack steps={w.steps} agents={data.agents} size={24} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Activity log" flush>
            {data.activity.length === 0 ? (
              <Empty title="Nothing logged yet" />
            ) : (
              <ul className="divide-y divide-line border-t border-line text-sm">
                {data.activity.map((a: any) => (
                  <li key={a.id} className="px-4 sm:px-5 py-2 flex gap-3 justify-between">
                    <span className="min-w-0 break-words"><span className={a.level === "error" ? "text-bad font-semibold" : "font-medium"}>{a.action}</span>{a.detail && <span className="text-ink-2">: {a.detail.slice(0, 110)}</span>}</span>
                    <time className="text-ink-3 whitespace-nowrap text-[13px]">{formatDate(a.createdAt)}</time>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="space-y-4 min-w-0">
          <Panel title="Needs your review" flush>
            {data.review.length === 0 ? (
              <p className="px-5 pb-4 text-sm text-ink-2">No drafts are waiting.</p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {data.review.map((c: any) => (
                  <li key={c.id}>
                    <Link href={`/content/${c.id}`} className="flex justify-between gap-2 px-4 sm:px-5 py-2.5 hover:bg-plane text-sm">
                      <span className="truncate font-medium">{c.title}</span>
                      <StatusBadge status={c.approvalStatus} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Coming up" flush>
            {data.upcoming.length === 0 ? (
              <p className="px-5 pb-4 text-sm text-ink-2">Nothing is scheduled. Approved content can be placed on the calendar.</p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {data.upcoming.map((c: any) => (
                  <li key={c.id}>
                    <Link href={`/content/${c.id}`} className="block px-4 sm:px-5 py-2.5 hover:bg-plane text-sm">
                      <span className="block truncate font-medium">{c.title}</span>
                      <time className="text-ink-3 text-[13px]">{formatDate(c.scheduledFor)}</time>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="AI usage today">
            <p className="text-sm"><strong>{data.tokensToday.toLocaleString("en-IN")}</strong> of {data.dailyTokenLimit.toLocaleString("en-IN")} tokens</p>
            <div className="h-2 rounded-full bg-plane-2 mt-2 overflow-hidden" role="progressbar" aria-valuenow={Math.round(usagePct)} aria-valuemin={0} aria-valuemax={100} aria-label="Daily AI usage">
              <div className="h-full bg-ultra rounded-full" style={{ width: `${usagePct}%` }} />
            </div>
            <p className="text-[13px] text-ink-3 mt-2">The team stops at this limit. Change it in Settings.</p>
          </Panel>

          <Panel title="Marketing results">
            {data.counts.metrics === 0 ? (
              <p className="text-sm text-ink-2">No results yet. <Link href="/analytics" className="text-ultra underline font-medium">Import a CSV report</Link> to see them here. Nothing is estimated.</p>
            ) : (
              <p className="text-sm text-ink-2">{data.counts.metrics.toLocaleString("en-IN")} imported values. <Link href="/analytics" className="text-ultra underline font-medium">Open analytics</Link></p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
