"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, Notice, PageHeader, Panel, Select, StatusBadge, Textarea } from "@/components/ui";
import { useCampaignOptions } from "@/components/workflow";

export default function VideoStudioPage() {
  const router = useRouter();
  const { data, error, loading, reload } = useApi<any>("/api/video", { poll: (d) => (d?.projects?.some((p: any) => ["planning", "rendering"].includes(p.status)) ? 2500 : false) });
  const campaigns = useCampaignOptions();
  const [form, setForm] = useState({ title: "", brief: "", platform: "Instagram Reels", durationSec: 30, format: "vertical", campaignId: "" });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const project = await api("/api/video", { body: { ...form, campaignId: form.campaignId || null } });
      router.push(`/video/${project.id}`);
    } catch (err) {
      setFormError(err);
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Video and Reels Studio" description="Plan first, then render. A plan stays a plan until a real video file exists." />
      <div className="grid lg:grid-cols-[1fr_1.1fr] gap-4 items-start">
        <Panel title="New video">
          <form onSubmit={submit} className="space-y-3">
            <Field label="Title"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="WebAR for furniture retailers" /></Field>
            <Field label="Brief"><Textarea rows={4} value={form.brief} onChange={(e) => setForm({ ...form, brief: e.target.value })} placeholder="Who is it for, and what should they understand or do?" /></Field>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Platform">
                <Select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>{["Instagram Reels", "YouTube Shorts", "YouTube", "LinkedIn", "Facebook"].map((p) => <option key={p}>{p}</option>)}</Select>
              </Field>
              <Field label="Length in seconds"><Input type="number" min={5} max={120} value={form.durationSec} onChange={(e) => setForm({ ...form, durationSec: Number(e.target.value) })} /></Field>
              <Field label="Shape">
                <Select value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })}>
                  {data && Object.entries<any>(data.formats).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
                </Select>
              </Field>
              <Field label="Campaign">
                <Select value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}>
                  <option value="">No campaign</option>
                  {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
            </div>
            <ErrorBanner error={formError} />
            <Button type="submit" busy={busy}>Generate plan</Button>
          </form>
          {data && !data.ffmpegAvailable && <div className="mt-3"><Notice tone="warn">Planning works, but rendering needs ffmpeg. Run npm install, or set FFMPEG_PATH.</Notice></div>}
        </Panel>
        <Panel title="Video projects" flush>
          {loading && !data ? <Loading /> : error && !data ? <div className="p-4"><ErrorBanner error={error} onRetry={reload} /></div> : !data?.projects?.length ? (
            <Empty title="No video projects yet">Generate a plan, adjust the scenes, then render an MP4.</Empty>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {data.projects.map((p: any) => (
                <li key={p.id}>
                  <Link href={`/video/${p.id}`} className="block px-4 sm:px-5 py-3 hover:bg-plane">
                    <div className="flex justify-between gap-3"><span className="font-semibold min-w-0 break-words">{p.title}</span><StatusBadge status={p.status} /></div>
                    <p className="text-[13px] text-ink-3">{p.plan ? `${p.plan.scenes.length} scenes, ${p.plan.scenes.reduce((n: number, s: any) => n + s.durationSec, 0)} seconds` : "No plan yet"}, updated {formatDate(p.updatedAt)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
