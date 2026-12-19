"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, Notice, PageHeader, Panel, Select, Tabs, Textarea, TrustBadge, useToast } from "@/components/ui";
import { GenerateForm } from "@/components/generate-form";
import { useCampaignOptions } from "@/components/workflow";
import type { WorkflowDetail } from "@/components/workflow";

export default function ImageStudioPage() {
  const { data, error, loading, reload } = useApi<any>("/api/images");
  const campaigns = useCampaignOptions();
  const [tab, setTab] = useState("template");
  const [tpl, setTpl] = useState({ title: "", heading: "", body: "", footer: "", size: "square", showLogo: false, backgroundResourceId: "", campaignId: "" });
  // The footer and logo start from the workspace's defaults: Plinkmind's only in the owner's workspace.
  const defaultsSet = useRef(false);
  useEffect(() => {
    if (defaultsSet.current || !data?.defaults) return;
    defaultsSet.current = true;
    setTpl((t) => ({ ...t, footer: t.footer || data.defaults.footer, showLogo: Boolean(data.defaults.showLogo) }));
  }, [data]);
  const [ai, setAi] = useState({ title: "", prompt: "", size: "square", campaignId: "" });
  const [prompts, setPrompts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();

  async function create(body: object) {
    setBusy(true);
    setFormError(null);
    try {
      await api("/api/images", { body });
      await reload();
      toast("Image saved to the library");
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  function promptsReady(d: WorkflowDetail) {
    const found: string[] = d.tasks.flatMap((t) => t.output?.image_prompts ?? []);
    setPrompts(found);
    if (found[0]) setAi((a) => ({ ...a, prompt: found[0] }));
  }

  const sizes: [string, { label: string }][] = data ? Object.entries(data.sizes) : [];
  const campaignField = (value: string, onChange: (v: string) => void) => (
    <Field label="Campaign">
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">No campaign</option>
        {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
    </Field>
  );

  return (
    <>
      {toastNode}
      <PageHeader title="Image and Creative Studio" description="Make branded graphics right here, or use an AI image provider if you connect one." />
      <div className="grid lg:grid-cols-[1fr_1.1fr] gap-4 items-start">
        <Panel>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: "template", label: "Branded template" }, { id: "prompts", label: "Write image prompts" }, { id: "ai", label: "AI image" }]} />
          {tab === "template" && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create({ action: "template", ...tpl, title: tpl.title || undefined, backgroundResourceId: tpl.backgroundResourceId || null, campaignId: tpl.campaignId || null }); }}>
              <p className="text-sm text-ink-2">Creates a real PNG on this server. Free, with no API needed.</p>
              <Field label="Main text"><Input value={tpl.heading} onChange={(e) => setTpl({ ...tpl, heading: e.target.value })} placeholder="See the sofa in your room before you buy" /></Field>
              <Field label="Supporting text"><Textarea rows={2} value={tpl.body} onChange={(e) => setTpl({ ...tpl, body: e.target.value })} /></Field>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Footer"><Input value={tpl.footer} onChange={(e) => setTpl({ ...tpl, footer: e.target.value })} /></Field>
                <Field label="Size"><Select value={tpl.size} onChange={(e) => setTpl({ ...tpl, size: e.target.value })}>{sizes.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</Select></Field>
                <Field label="Background photo">
                  <Select value={tpl.backgroundResourceId} onChange={(e) => setTpl({ ...tpl, backgroundResourceId: e.target.value })}>
                    <option value="">None, use brand colors</option>
                    {data?.images?.map((i: any) => <option key={i.id} value={i.id}>{i.title}</option>)}
                  </Select>
                </Field>
                {campaignField(tpl.campaignId, (v) => setTpl({ ...tpl, campaignId: v }))}
              </div>
              {data?.own && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tpl.showLogo} onChange={() => setTpl({ ...tpl, showLogo: !tpl.showLogo })} /> Add the Plinkmind logo</label>}
              <ErrorBanner error={formError} />
              <Button type="submit" busy={busy}>Create image</Button>
              <p className="text-[13px] text-ink-3">Set your exact brand colors in <Link href="/settings" className="underline">Settings</Link>.</p>
            </form>
          )}
          {tab === "prompts" && (
            <div className="space-y-3">
              <p className="text-sm text-ink-2">The Creative Design agent turns your brief into detailed prompts. This creates text only, not an image.</p>
              <GenerateForm formats={[{ id: "image_brief", label: "Image brief with prompts" }]} submitLabel="Write prompts" briefPlaceholder="What should the image show, and where will it be used?" onFinished={promptsReady} />
              {prompts.length > 0 && (
                <ul className="space-y-2">
                  {prompts.map((p, i) => (
                    <li key={i} className="rounded-lg bg-plane p-3 text-sm">
                      <p className="break-words">{p}</p>
                      <Button small variant="secondary" className="mt-2" onClick={() => { setAi({ ...ai, prompt: p }); setTab("ai"); }}>Use this prompt</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {tab === "ai" && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create({ action: "generate", ...ai, title: ai.title || undefined, campaignId: ai.campaignId || null }); }}>
              {data?.aiProblem && <Notice tone="warn">{data.aiProblem} <Link href="/settings" className="underline font-semibold">Open Settings</Link></Notice>}
              <Field label="Prompt"><Textarea rows={5} value={ai.prompt} onChange={(e) => setAi({ ...ai, prompt: e.target.value })} /></Field>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Size"><Select value={ai.size} onChange={(e) => setAi({ ...ai, size: e.target.value })}>{sizes.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</Select></Field>
                {campaignField(ai.campaignId, (v) => setAi({ ...ai, campaignId: v }))}
              </div>
              <ErrorBanner error={formError} />
              <Button type="submit" busy={busy} disabled={Boolean(data?.aiProblem)}>Generate image</Button>
            </form>
          )}
        </Panel>

        <Panel title="Your images">
          {loading && !data ? <Loading /> : error && !data ? <ErrorBanner error={error} onRetry={reload} /> : !data?.images?.length ? (
            <Empty title="No images yet">Images you create or upload will appear here, ready to use in campaigns.</Empty>
          ) : (
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3" data-testid="image-gallery">
              {data.images.map((i: any) => (
                <li key={i.id} className="min-w-0">
                  <Link href={`/resources/${i.id}`} className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/resources/${i.id}/file`} alt={i.title} loading="lazy" className="w-full aspect-square object-cover rounded-lg bg-plane" />
                    <p className="text-[13px] font-medium truncate mt-1">{i.title}</p>
                  </Link>
                  <TrustBadge level={i.trustLevel} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
