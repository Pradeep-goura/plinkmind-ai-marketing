"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Copy, Download } from "lucide-react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Loading, Markdown, Notice, Panel, Select, StatusBadge, Tabs, Textarea, useToast } from "@/components/ui";
import { CONTENT_TYPE_LABELS } from "@/components/generate-form";
import { useAgents, useCampaignOptions, WorkflowRun } from "@/components/workflow";

export default function ContentItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { data, error, loading, reload } = useApi<any>(`/api/content/${id}`);
  const campaigns = useCampaignOptions();
  const agents = useAgents();
  const { data: images } = useApi<any>("/api/images");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [view, setView] = useState("edit");
  const [when, setWhen] = useState("");
  const [url, setUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [regenId, setRegenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();
  const item = data?.item;
  const version = item?.version;

  useEffect(() => {
    if (item) {
      setTitle(item.title);
      setBody(item.body);
    }
    // Only refill the editor when the saved version changes, so unsaved typing is kept.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, version]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const dirty = title !== item.title || body !== item.body;

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await reload();
      if (done) toast(done);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }
  const action = (name: string, extra: object = {}) => api(`/api/content/${id}`, { body: { action: name, ...extra } });
  const patch = (fields: object) => api(`/api/content/${id}`, { method: "PATCH", body: fields });
  const save = () => run("save", () => patch({ title, body }), "Changes saved");
  const media: string[] = item.mediaResourceIds ?? [];

  return (
    <>
      {toastNode}
      <Link href="/content" className="text-sm font-semibold text-ultra hover:underline">Content Studio</Link>
      <div className="grid lg:grid-cols-[1fr_320px] gap-4 mt-2 items-start">
        <div className="space-y-3 min-w-0">
          <Input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} className="!text-xl font-display font-bold" />
          <Panel>
            <Tabs value={view} onChange={setView} tabs={[{ id: "edit", label: "Edit" }, { id: "preview", label: "Preview" }, { id: "versions", label: `Versions (${data.versions.length})` }]} />
            {view === "edit" && <Textarea aria-label="Content" rows={20} value={body} onChange={(e) => setBody(e.target.value)} className="font-[inherit]" />}
            {view === "preview" && (body.trim() ? <Markdown>{body}</Markdown> : <p className="text-ink-2 text-sm">Nothing to preview yet.</p>)}
            {view === "versions" && (
              <ul className="divide-y divide-line">
                {data.versions.map((v: any) => (
                  <li key={v.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                    <span>Version {v.version}: {v.note}<span className="text-ink-3 block text-[13px]">{formatDate(v.createdAt)}</span></span>
                    {v.version !== item.version && <Button small variant="secondary" busy={busy === `v${v.version}`} onClick={() => run(`v${v.version}`, () => action("restore_version", { version: v.version }), "Version restored")}>Restore</Button>}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2 mt-3">
              <Button onClick={save} busy={busy === "save"} disabled={!dirty}>Save changes</Button>
              <Button variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(body); toast("Copied"); } catch { setActionError("Your browser blocked copying. Select the text and copy it manually."); } }}><Copy size={14} aria-hidden /> Copy</Button>
              <span className="inline-flex gap-1 items-center text-sm ml-auto flex-wrap">
                <Download size={14} className="text-ink-3" aria-hidden />
                {["docx", "md", "html", "txt"].map((f) => <a key={f} href={`/api/content/${id}/export?format=${f}`} className="font-semibold text-ultra hover:underline px-1 uppercase text-[13px]">{f}</a>)}
              </span>
            </div>
          </Panel>
          <ErrorBanner error={actionError} />
          {item.generationPrompt && (
            <Panel title="Regenerate with AI">
              <p className="text-sm text-ink-2 mb-2">The new text is added as a version, and the item returns to draft.</p>
              <Textarea rows={2} aria-label="What to change" placeholder="What should change? Example: Shorter, with a stronger first line." value={notes} onChange={(e) => setNotes(e.target.value)} />
              <Button className="mt-2" variant="secondary" busy={busy === "regen"} onClick={() => run("regen", async () => { const r = await action("regenerate", { notes }); setRegenId(r.workflowId); })}>Regenerate</Button>
              {regenId && <div className="mt-3"><WorkflowRun id={regenId} agents={agents} onFinished={() => { reload(); toast("New version ready"); }} /></div>}
            </Panel>
          )}
          {item.generationPrompt && <p className="text-[13px] text-ink-3">AI-generated. Check facts and claims before you approve it.</p>}
        </div>

        <aside className="space-y-3 min-w-0">
          <Panel title="Status">
            <dl className="text-sm space-y-1.5 mb-3">
              <div className="flex justify-between gap-2 items-center"><dt className="text-ink-2">Approval</dt><dd><StatusBadge status={item.approvalStatus} /></dd></div>
              <div className="flex justify-between gap-2 items-center"><dt className="text-ink-2">Publication</dt><dd><StatusBadge status={item.publicationStatus} /></dd></div>
              {item.scheduledFor && <div className="flex justify-between gap-2"><dt className="text-ink-2">Scheduled for</dt><dd>{formatDate(item.scheduledFor)}</dd></div>}
              {item.publishedAt && <div className="flex justify-between gap-2"><dt className="text-ink-2">Published</dt><dd>{formatDate(item.publishedAt)}, recorded by you</dd></div>}
              {item.publishedUrl && <div><a href={item.publishedUrl} target="_blank" rel="noreferrer" className="text-ultra underline break-all">{item.publishedUrl}</a></div>}
            </dl>
            <div className="space-y-2">
              {item.approvalStatus === "draft" && <Button className="w-full" variant="secondary" busy={busy === "rev"} onClick={() => run("rev", () => action("submit_review"), "Sent for review")}>Send for review</Button>}
              {item.approvalStatus !== "approved" && <Button className="w-full" busy={busy === "app"} onClick={() => run("app", () => action("approve"), "Approved")}>Approve</Button>}
              {item.approvalStatus !== "draft" && item.publicationStatus !== "published" && <Button className="w-full" variant="ghost" busy={busy === "dr"} onClick={() => run("dr", () => action("return_to_draft"), "Returned to draft")}>Return to draft</Button>}
            </div>
          </Panel>

          {item.approvalStatus === "approved" && item.publicationStatus !== "published" && (
            <Panel title="Publish">
              <Notice>Nothing posts automatically. Scheduling places this on your calendar so that you can post it on time.</Notice>
              <div className="space-y-2 mt-3">
                <Field label="Date and time"><Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
                <Button className="w-full" variant="secondary" disabled={!when} busy={busy === "sch"} onClick={() => run("sch", () => action("schedule", { scheduledFor: new Date(when).toISOString() }), "Scheduled")}>Schedule on calendar</Button>
                {item.publicationStatus === "scheduled" && <Button className="w-full" variant="ghost" busy={busy === "uns"} onClick={() => run("uns", () => action("unschedule"), "Removed from calendar")}>Remove from calendar</Button>}
                <hr className="border-line my-3" />
                <Field label="Link to the live post (optional)"><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></Field>
                <Button className="w-full" variant="secondary" busy={busy === "pub"} onClick={() => run("pub", () => action("record_published", { url }), "Recorded as published")}>I published this</Button>
                <Button className="w-full" variant="ghost" busy={busy === "hook"} onClick={() => run("hook", () => action("send_webhook"), "Sent to your webhook")}>Send to my webhook</Button>
                <p className="text-[13px] text-ink-3">The webhook only confirms delivery to your automation. It does not confirm the post went live.</p>
              </div>
            </Panel>
          )}

          <Panel title="Details">
            <div className="space-y-2.5">
              <Field label="Format">
                <Select value={item.contentType} onChange={(e) => run("f", () => patch({ contentType: e.target.value }))}>
                  {Object.entries(CONTENT_TYPE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
              <Field label="Campaign">
                <Select value={item.campaignId ?? ""} onChange={(e) => run("c", () => patch({ campaignId: e.target.value || null }), "Campaign updated")}>
                  <option value="">No campaign</option>
                  {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <MetaField label="Platform" value={item.platform} onSave={(v) => run("p", () => patch({ platform: v }))} />
              <MetaField label="Target audience" value={item.audience} onSave={(v) => run("a", () => patch({ audience: v }))} />
              <MetaField label="Marketing objective" value={item.objective} onSave={(v) => run("o", () => patch({ objective: v }))} />
              <p className="text-[13px] text-ink-3">Created {formatDate(item.createdAt)}. Updated {formatDate(item.updatedAt)}.</p>
            </div>
          </Panel>

          <Panel title="Images">
            {media.length > 0 && (
              <ul className="grid grid-cols-3 gap-1.5 mb-2">
                {media.map((m) => (
                  <li key={m} className="relative group">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/resources/${m}/file`} alt="" className="rounded-md aspect-square object-cover w-full" />
                    <button aria-label="Remove image" onClick={() => run("m", () => patch({ mediaResourceIds: media.filter((x) => x !== m) }))} className="absolute top-0.5 right-0.5 bg-ink text-white rounded px-1 text-xs">×</button>
                  </li>
                ))}
              </ul>
            )}
            {images?.images?.length ? (
              <Select aria-label="Attach an image" value="" onChange={(e) => e.target.value && run("m", () => patch({ mediaResourceIds: [...media, e.target.value] }), "Image attached")}>
                <option value="">Attach an image from the library</option>
                {images.images.filter((i: any) => !media.includes(i.id)).map((i: any) => <option key={i.id} value={i.id}>{i.title}</option>)}
              </Select>
            ) : <p className="text-sm text-ink-2">No images yet. <Link className="text-ultra underline" href="/images">Create one</Link></p>}
          </Panel>

          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" busy={busy === "dup"} onClick={() => run("dup", async () => { const c = await action("duplicate"); router.push(`/content/${c.id}`); })}>Duplicate</Button>
            {item.archived ? <Button variant="secondary" className="flex-1" busy={busy === "arc"} onClick={() => run("arc", () => action("restore"), "Restored")}>Restore</Button> : <Button variant="danger" className="flex-1" busy={busy === "arc"} onClick={() => run("arc", () => action("archive"), "Archived")}>Archive</Button>}
          </div>
        </aside>
      </div>
    </>
  );
}

function MetaField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <Field label={label}><Input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && onSave(text)} /></Field>;
}
