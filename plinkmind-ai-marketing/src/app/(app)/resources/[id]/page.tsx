"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Loading, Notice, Panel, Select, Textarea, TRUST_LABELS, TrustBadge, useToast } from "@/components/ui";

const CATEGORIES: Record<string, string> = { company: "Company knowledge", brand: "Brand identity", market: "Market intelligence", content: "Content library", campaign: "Campaign library", analytics: "Analytics and learnings" };

export default function ResourcePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: r, error, loading, reload } = useApi<any>(`/api/resources/${id}`);
  const [form, setForm] = useState<any>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();

  useEffect(() => {
    if (r) setForm({ title: r.title, description: r.description, category: r.category, trustLevel: r.trustLevel, pinned: r.pinned, text: r.textContent });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r?.id, r?.version]);

  if (loading && !r) return <Loading />;
  if (error && !r) return <ErrorBanner error={error} onRetry={reload} />;
  if (!form) return <Loading />;

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await reload();
      toast(done);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }
  const isImage = r.mimeType?.startsWith("image/");
  const isVideo = r.mimeType?.startsWith("video/");
  const isAudio = r.mimeType?.startsWith("audio/");
  const editableText = r.extractionStatus === "extracted" && !r.hasFile;
  const set = (k: string) => (e: React.ChangeEvent<any>) => setForm({ ...form, [k]: e.target.value });

  return (
    <>
      {toastNode}
      <Link href="/resources" className="text-sm font-semibold text-ultra hover:underline">Shared Resource Library</Link>
      <header className="mt-2 mb-4 flex flex-wrap gap-3 items-center">
        <h1 className="text-[26px] font-bold tracking-tight min-w-0 break-words">{r.title}</h1>
        <TrustBadge level={r.trustLevel} />
        {r.status === "archived" && <span className="text-sm font-semibold text-bad">Archived</span>}
      </header>
      <div className="mb-3"><ErrorBanner error={actionError} /></div>
      <div className="grid lg:grid-cols-[1.5fr_1fr] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          {r.hasFile && (
            <Panel>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {isImage && <img src={`/api/resources/${id}/file`} alt={r.title} className="rounded-lg max-h-[60vh] mx-auto mb-3" />}
              {isVideo && <video src={`/api/resources/${id}/file`} controls className="rounded-lg max-h-[60vh] mx-auto mb-3" />}
              {isAudio && <audio src={`/api/resources/${id}/file`} controls className="w-full mb-3" />}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-sm text-ink-2 break-all">{r.originalName}{r.sizeBytes ? `, ${(r.sizeBytes / 1048576).toFixed(2)} MB` : ""}</p>
                <a href={`/api/resources/${id}/file?download=1`}><Button small variant="secondary"><Download size={14} aria-hidden /> Download</Button></a>
              </div>
            </Panel>
          )}
          <Panel title="Text available to agents">
            {r.extractionStatus === "failed" && <Notice tone="warn">The text in this file could not be read: {r.extractionError}. Agents cannot use its contents.</Notice>}
            {r.extractionStatus === "not_applicable" && <Notice>Agents can find this file by its title and description, but they cannot see inside it.</Notice>}
            {editableText ? (
              <>
                <Textarea rows={16} aria-label="Text" value={form.text} onChange={set("text")} />
                <Button className="mt-2" variant="secondary" disabled={form.text === r.textContent} busy={busy === "text"} onClick={() => run("text", () => api(`/api/resources/${id}`, { method: "PATCH", body: { text: form.text } }), "New version saved")}>Save as new version</Button>
              </>
            ) : r.textContent ? (
              <pre className="whitespace-pre-wrap break-words text-sm bg-plane rounded-lg p-3 max-h-96 overflow-y-auto font-[inherit]">{r.textContent.slice(0, 20000)}</pre>
            ) : null}
          </Panel>
          <Panel title={`Version history (${r.versions.length})`}>
            <ul className="divide-y divide-line text-sm">
              {r.versions.map((v: any) => (
                <li key={v.id} className="py-2 flex justify-between gap-3 items-center">
                  <span>Version {v.version}{v.version === r.version && <span className="font-semibold text-good"> (current)</span>}: {v.note}<span className="block text-[13px] text-ink-3">{TRUST_LABELS[v.trustLevel]}, {formatDate(v.createdAt)}, by {v.createdBy}</span></span>
                  {v.hasFile && <a className="text-ultra font-semibold hover:underline text-[13px] whitespace-nowrap" href={`/api/resources/${id}/file?version=${v.id}&download=1`}>Download</a>}
                </li>
              ))}
            </ul>
            {r.hasFile && (
              <div className="mt-3 flex flex-wrap gap-2 items-center border-t border-line pt-3">
                <input type="file" aria-label="New version file" className="text-sm flex-1 min-w-48" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                <Button small variant="secondary" disabled={!file} busy={busy === "ver"} onClick={() => run("ver", async () => { const form2 = new FormData(); form2.set("file", file!); await api(`/api/resources/${id}`, { form: form2 }); setFile(null); }, "New version uploaded")}>Upload new version</Button>
              </div>
            )}
          </Panel>
        </div>
        <Panel title="Details">
          <div className="space-y-2.5">
            <Field label="Title"><Input value={form.title} onChange={set("title")} /></Field>
            <Field label="Description"><Textarea rows={3} value={form.description} onChange={set("description")} /></Field>
            <Field label="Section"><Select value={form.category} onChange={set("category")}>{Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            <Field label="How far can this be trusted?" hint="Only you can mark an item as verified or approved. Agents treat those as facts."><Select value={form.trustLevel} onChange={set("trustLevel")}>{Object.entries(TRUST_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.pinned} onChange={() => setForm({ ...form, pinned: !form.pinned })} /> Always give this to agents with access to this section</label>
            {r.sourceUrl && <p className="text-sm break-all"><span className="font-semibold text-ink-2">Source: </span><a href={r.sourceUrl} target="_blank" rel="noreferrer" className="text-ultra underline">{r.sourceUrl}</a></p>}
            <p className="text-[13px] text-ink-3">Created by {r.createdBy}, {formatDate(r.createdAt)}</p>
            <div className="flex gap-2 flex-wrap">
              <Button busy={busy === "meta"} onClick={() => run("meta", () => api(`/api/resources/${id}`, { method: "PATCH", body: { title: form.title, description: form.description, category: form.category, trustLevel: form.trustLevel, pinned: form.pinned } }), "Details saved")}>Save details</Button>
              {r.status === "active" ? <Button variant="danger" busy={busy === "arc"} onClick={() => run("arc", () => api(`/api/resources/${id}`, { method: "PATCH", body: { status: "archived" } }), "Archived. Agents can no longer use it")}>Archive</Button> : <Button variant="secondary" busy={busy === "arc"} onClick={() => run("arc", () => api(`/api/resources/${id}`, { method: "PATCH", body: { status: "active" } }), "Restored")}>Restore</Button>}
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
