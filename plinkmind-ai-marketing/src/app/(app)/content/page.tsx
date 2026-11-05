"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, PageHeader, Panel, Select, Tabs, Textarea } from "@/components/ui";
import { CONTENT_TYPE_LABELS, ContentList, GenerateForm } from "@/components/generate-form";

const FORMAT_TABS = [
  { id: "", label: "All" },
  { id: "social_post", label: "Posts" },
  { id: "carousel", label: "Carousels" },
  { id: "video_script", label: "Reels and videos" },
  { id: "image_brief", label: "Images" },
  { id: "blog_article", label: "Blogs" },
  { id: "email", label: "Emails" },
  { id: "landing_page", label: "Landing pages" },
  { id: "presentation", label: "Presentations" },
  { id: "campaign_brief", label: "Campaigns" },
  { id: "archived", label: "Archived" },
];
const FORMATS = Object.entries(CONTENT_TYPE_LABELS).map(([id, label]) => ({ id, label }));
const PLATFORMS = ["LinkedIn", "Instagram", "Facebook", "YouTube", "X", "Pinterest", "Website", "Email"];

function WriteByHand() {
  const router = useRouter();
  const [form, setForm] = useState({ title: "", contentType: "social_post", platform: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const item = await api("/api/content", { body: form });
      router.push(`/content/${item.id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label="Title"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Format"><Select value={form.contentType} onChange={(e) => setForm({ ...form, contentType: e.target.value })}>{FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</Select></Field>
        <Field label="Platform"><Select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}><option value="">Any</option>{PLATFORMS.map((p) => <option key={p}>{p}</option>)}</Select></Field>
      </div>
      <Field label="Text"><Textarea rows={6} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field>
      <ErrorBanner error={error} />
      <Button type="submit" busy={busy}>Save draft</Button>
    </form>
  );
}

export default function ContentStudioPage() {
  const [tab, setTab] = useState("");
  const [mode, setMode] = useState<"none" | "generate" | "write">("none");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const params = new URLSearchParams();
  if (tab === "archived") params.set("archived", "1");
  else if (tab) params.set("type", tab);
  if (q.trim()) params.set("q", q.trim());
  if (["draft", "review", "approved"].includes(status)) params.set("approval", status);
  if (["scheduled", "handed_off", "published"].includes(status)) params.set("publication", status);
  const query = params.toString();
  const { data, error, loading, reload } = useApi<any[]>(`/api/content${query ? `?${query}` : ""}`);

  return (
    <>
      <PageHeader
        title="Content Studio"
        description="Everything your team has written, from first draft to published."
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setMode(mode === "write" ? "none" : "write")}>Write by hand</Button>
            <Button onClick={() => setMode(mode === "generate" ? "none" : "generate")}>Create with AI</Button>
          </div>
        }
      />
      {mode === "generate" && <Panel title="Create with AI" className="mb-4"><GenerateForm formats={FORMATS} platforms={PLATFORMS} submitLabel="Generate draft" onFinished={reload} /></Panel>}
      {mode === "write" && <Panel title="Write by hand" className="mb-4"><WriteByHand /></Panel>}

      <Tabs tabs={FORMAT_TABS} value={tab} onChange={setTab} />
      <div className="flex flex-wrap gap-3 mb-3">
        <Input aria-label="Search by title" placeholder="Search by title" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-48">
          <option value="">Any status</option>
          <option value="draft">Draft</option>
          <option value="review">In review</option>
          <option value="approved">Approved</option>
          <option value="scheduled">Scheduled</option>
          <option value="handed_off">Sent to webhook</option>
          <option value="published">Published</option>
        </Select>
      </div>
      <Panel flush>
        {loading && !data ? <Loading /> : error && !data ? <div className="p-4"><ErrorBanner error={error} onRetry={reload} /></div> : !data?.length ? (
          <Empty title={query ? "Nothing matches" : "No content yet"} action={!query && <Button onClick={() => setMode("generate")}>Create with AI</Button>}>{query ? "Try another format or search." : "Generate a draft here, or ask the Commander for a whole campaign."}</Empty>
        ) : <ContentList items={data} />}
      </Panel>
    </>
  );
}
