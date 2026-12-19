"use client";

import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { useApi } from "@/lib/client";
import { Button, ErrorBanner, Loading, Notice, PageHeader, Panel } from "@/components/ui";
import { SKIP_SETUP_KEY, type SetupData, type SetupItem } from "@/lib/setup-client";

function Row({ item }: { item: SetupItem }) {
  const Icon = item.done ? CheckCircle2 : Circle;
  return (
    <li className="flex items-center gap-3 px-4 sm:px-5 py-3" data-testid={`setup-${item.id}`} data-done={item.done ? "true" : "false"}>
      <Icon size={20} className={item.done ? "text-good shrink-0" : "text-ink-3 shrink-0"} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{item.label}</p>
        <p className="text-[13px] text-ink-2">
          {item.done ? (item.fromServer ? "Done, from server settings" : "Done") : "Not done yet"}
          {item.required && !item.done && <span className="font-semibold"> · Needed to start</span>}
        </p>
      </div>
      <Link href={item.href} className="text-sm font-semibold text-ultra hover:underline whitespace-nowrap">{item.done ? "Change" : "Set up"}</Link>
    </li>
  );
}

export default function SetupPage() {
  const { data, error, loading, reload } = useApi<SetupData>("/api/setup");
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!data) return null;
  const required = data.items.filter((i) => i.required);
  const optional = data.items.filter((i) => !i.required);
  const done = data.items.filter((i) => i.done).length;

  return (
    <>
      <PageHeader title="Set up your workspace" description="Your workspace uses only the keys and accounts you add here. Keys stay on the server and are never shown again." />
      <div className="mb-4">
        {data.requiredDone ? (
          <Notice tone="good">
            <strong>You are ready to start.</strong> {done} of {data.items.length} done. The rest are optional. <Link href="/" className="underline font-semibold">Open the dashboard</Link>
          </Notice>
        ) : (
          <Notice tone="warn">
            <strong>Two steps before the team can work for you:</strong> add your company and connect an AI provider. Gemini, Groq and Ollama have free options.
          </Notice>
        )}
      </div>
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Panel title="Needed to start" flush>
          <ul className="divide-y divide-line border-t border-line">{required.map((item) => <Row key={item.id} item={item} />)}</ul>
        </Panel>
        <Panel title="Optional" flush>
          <ul className="divide-y divide-line border-t border-line">{optional.map((item) => <Row key={item.id} item={item} />)}</ul>
        </Panel>
      </div>
      {!data.requiredDone && (
        <div className="mt-4">
          <Button
            variant="ghost"
            onClick={() => {
              sessionStorage.setItem(SKIP_SETUP_KEY, "1");
              window.location.href = "/";
            }}
          >
            Skip for now and open the dashboard
          </Button>
        </div>
      )}
    </>
  );
}
