"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Select, StatusBadge, Textarea } from "./ui";
import { useAgents, useCampaignOptions, WorkflowRun, type WorkflowDetail } from "./workflow";

export type FormatOption = { id: string; label: string };

/** Sends a brief to the right specialist and saves the result as a draft. Shared by the studios. */
export function GenerateForm({ formats, platforms, showKeyword, defaultFormat, submitLabel, briefPlaceholder, onFinished }: { formats: FormatOption[]; platforms?: string[]; showKeyword?: boolean; defaultFormat?: string; submitLabel: string; briefPlaceholder?: string; onFinished?: (d: WorkflowDetail) => void }) {
  const agents = useAgents();
  const campaigns = useCampaignOptions();
  const [form, setForm] = useState({ contentType: defaultFormat ?? formats[0].id, title: "", platform: "", audience: "", objective: "", keyword: "", brief: "", campaignId: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api("/api/studio/generate", { body: { ...form, title: form.title || undefined, keyword: form.keyword || undefined, campaignId: form.campaignId || null } });
      setWorkflowId(res.workflowId);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Format">
          <Select value={form.contentType} onChange={set("contentType")}>{formats.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</Select>
        </Field>
        {platforms && (
          <Field label="Platform">
            <Select value={form.platform} onChange={set("platform")}>
              <option value="">Any</option>
              {platforms.map((p) => <option key={p}>{p}</option>)}
            </Select>
          </Field>
        )}
        {showKeyword && <Field label="Primary keyword"><Input value={form.keyword} onChange={set("keyword")} placeholder="webar for real estate" /></Field>}
        <Field label="Target audience"><Input value={form.audience} onChange={set("audience")} placeholder="Real estate developers in India" /></Field>
        <Field label="Marketing objective"><Input value={form.objective} onChange={set("objective")} placeholder="Explain the value of WebAR" /></Field>
        <Field label="Campaign">
          <Select value={form.campaignId} onChange={set("campaignId")}>
            <option value="">No campaign</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Title (optional)"><Input value={form.title} onChange={set("title")} /></Field>
      </div>
      <Field label="Brief"><Textarea rows={4} value={form.brief} onChange={set("brief")} placeholder={briefPlaceholder ?? "What should this say, and what should the reader do next?"} /></Field>
      <ErrorBanner error={error} />
      <Button type="submit" busy={busy}>{submitLabel}</Button>
      {workflowId && (
        <div className="pt-1">
          <WorkflowRun id={workflowId} agents={agents} onFinished={onFinished} />
        </div>
      )}
    </form>
  );
}

export function ContentList({ items }: { items: any[] }) {
  const LABELS = CONTENT_TYPE_LABELS;
  return (
    <ul className="divide-y divide-line">
      {items.map((c) => (
        <li key={c.id}>
          <Link href={`/content/${c.id}`} className="block px-4 sm:px-5 py-3 hover:bg-plane transition-colors">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold min-w-0 break-words">{c.title}</p>
              <div className="flex gap-1 flex-wrap justify-end shrink-0"><StatusPair approval={c.approvalStatus} publication={c.publicationStatus} /></div>
            </div>
            <p className="text-[13px] text-ink-3 mt-0.5">{LABELS[c.contentType] ?? c.contentType}{c.platform ? `, ${c.platform}` : ""}</p>
            {c.excerpt && <p className="text-sm text-ink-2 line-clamp-1 mt-0.5">{c.excerpt.replace(/[#*_]/g, "")}</p>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function StatusPair({ approval, publication }: { approval: string; publication: string }) {
  return (
    <>
      {publication === "unpublished" ? <StatusBadge status={approval} /> : <StatusBadge status={publication} />}
    </>
  );
}

export const CONTENT_TYPE_LABELS: Record<string, string> = {
  social_post: "Post",
  carousel: "Carousel",
  video_script: "Reel or video script",
  image_brief: "Image brief",
  blog_article: "Blog article",
  landing_page: "Landing page",
  email: "Email",
  campaign_brief: "Campaign brief",
  presentation: "Presentation outline",
  infographic: "Infographic brief",
  guide: "Downloadable guide",
  content_calendar: "Content calendar",
  report: "Report",
  document: "Document",
};
