"use client";

import Link from "next/link";
import { useState } from "react";
import { FileText, Film, Image as ImageIcon, Music } from "lucide-react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, PageHeader, Panel, Select, Tabs, Textarea, TrustBadge, TRUST_LABELS, useToast } from "@/components/ui";

const CATEGORIES: Record<string, string> = { company: "Company knowledge", brand: "Brand identity", market: "Market intelligence", content: "Content library", campaign: "Campaign library", analytics: "Analytics and learnings" };

function kindIcon(mime: string | null) {
  if (mime?.startsWith("image/")) return ImageIcon;
  if (mime?.startsWith("video/")) return Film;
  if (mime?.startsWith("audio/")) return Music;
  return FileText;
}

export default function ResourcesPage() {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [trust, setTrust] = useState("");
  const query = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(category && { category }), ...(trust && { trustLevel: trust }) }).toString();
  const { data, error, loading, reload } = useApi<any[]>(`/api/resources${query ? `?${query}` : ""}`);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("file");
  const [meta, setMeta] = useState({ title: "", description: "", category: "company", trustLevel: "verified_company", sourceUrl: "" });
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();
  const set = (k: keyof typeof meta) => (e: React.ChangeEvent<any>) => setMeta({ ...meta, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      if (mode === "file") {
        if (!file) throw new Error("Choose a file to upload.");
        const form = new FormData();
        form.set("file", file);
        Object.entries(meta).forEach(([k, v]) => form.set(k, v));
        const row = await api("/api/resources", { form });
        toast(row.extractionStatus === "failed" ? "Uploaded, but its text could not be read" : "Uploaded");
      } else {
        await api("/api/resources", { body: { ...meta, text } });
        toast("Saved");
      }
      setMeta({ ...meta, title: "", description: "", sourceUrl: "" });
      setFile(null);
      setText("");
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {toastNode}
      <PageHeader title="Shared Resource Library" description="What your agents know. Each item shows how far it can be trusted, and agents see that label too." action={<Button onClick={() => setOpen(!open)}>{open ? "Close" : "Add resource"}</Button>} />
      {open && (
        <Panel className="mb-4">
          <Tabs value={mode} onChange={setMode} tabs={[{ id: "file", label: "Upload a file" }, { id: "text", label: "Write text" }]} />
          <form onSubmit={submit} className="space-y-3">
            {mode === "file" ? (
              <Field label="File" hint={`PDF, TXT, MD, DOCX, CSV, PNG, JPG, WEBP, MP4, WEBM, MOV, MP3, WAV or M4A`}>
                <input data-testid="resource-file" type="file" className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-plane-2 file:px-3 file:py-2 file:font-semibold" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !meta.title) setMeta({ ...meta, title: f.name.replace(/\.[^.]+$/, "") }); }} />
              </Field>
            ) : (
              <Field label="Text"><Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} /></Field>
            )}
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Title"><Input value={meta.title} onChange={set("title")} /></Field>
              <Field label="Source link (optional)"><Input value={meta.sourceUrl} onChange={set("sourceUrl")} placeholder="https://" /></Field>
              <Field label="Section"><Select value={meta.category} onChange={set("category")}>{Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
              <Field label="How far can this be trusted?"><Select value={meta.trustLevel} onChange={set("trustLevel")}>{Object.entries(TRUST_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            </div>
            <Field label="Description (optional)"><Input value={meta.description} onChange={set("description")} /></Field>
            <ErrorBanner error={formError} />
            <Button type="submit" busy={busy}>{mode === "file" ? "Upload" : "Save"}</Button>
          </form>
        </Panel>
      )}
      <div className="flex flex-wrap gap-3 mb-3">
        <Input aria-label="Search the library" placeholder="Search titles and document text" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
        <Select aria-label="Filter by section" value={category} onChange={(e) => setCategory(e.target.value)} className="max-w-56">
          <option value="">All sections</option>
          {Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Select aria-label="Filter by trust" value={trust} onChange={(e) => setTrust(e.target.value)} className="max-w-64">
          <option value="">Any trust level</option>
          {Object.entries(TRUST_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </div>
      <Panel flush>
        {loading && !data ? <Loading /> : error && !data ? <div className="p-4"><ErrorBanner error={error} onRetry={reload} /></div> : !data?.length ? (
          <Empty title={query ? "Nothing matches" : "The library is empty"}>{query ? "Try other words, or clear the filters." : "Add your logo, brand guide and product documents so agents can use them."}</Empty>
        ) : (
          <ul className="divide-y divide-line" data-testid="resource-list">
            {data.map((r) => {
              const Icon = kindIcon(r.mimeType);
              return (
                <li key={r.id}>
                  <Link href={`/resources/${r.id}`} className="flex gap-3 px-4 sm:px-5 py-3 hover:bg-plane transition-colors items-start">
                    <Icon size={18} className="text-ink-3 mt-0.5 shrink-0" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold break-words">{r.title}</p>
                      <p className="text-[13px] text-ink-3">{CATEGORIES[r.category]}, version {r.version}, {formatDate(r.updatedAt)}{r.extractionStatus === "failed" ? ", text could not be read" : ""}</p>
                    </div>
                    <TrustBadge level={r.trustLevel} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
