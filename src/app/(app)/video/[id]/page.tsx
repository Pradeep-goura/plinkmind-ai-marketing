"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { Download, Plus, Trash2 } from "lucide-react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Loading, Notice, Panel, Select, StatusBadge, Textarea, useToast } from "@/components/ui";
import { useAgents, WorkflowRun } from "@/components/workflow";

const list = (items: string[] = []) => <ul className="list-disc pl-5 space-y-0.5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

export default function VideoProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const agents = useAgents();
  const { data: project, error, loading, reload } = useApi<any>(`/api/video/${id}`, { poll: (d) => (d && ["planning", "rendering"].includes(d.status) ? 1500 : false) });
  const { data: library } = useApi<any[]>("/api/resources");
  const [scenes, setScenes] = useState<any[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();

  useEffect(() => {
    if (project?.plan && !dirty) setScenes(project.plan.scenes);
  }, [project, dirty]);

  if (loading && !project) return <Loading />;
  if (error && !project) return <ErrorBanner error={error} onRetry={reload} />;
  const images = library?.filter((r) => r.mimeType?.startsWith("image/")) ?? [];
  const audio = library?.filter((r) => r.mimeType?.startsWith("audio/")) ?? [];
  const plan = project.plan;
  const total = scenes.reduce((n, s) => n + Number(s.durationSec || 0), 0);
  const updateScene = (i: number, fields: object) => { setScenes(scenes.map((s, j) => (j === i ? { ...s, ...fields } : s))); setDirty(true); };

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
  const saveScenes = async () => {
    await api(`/api/video/${id}`, { method: "PATCH", body: { scenes: scenes.map((s) => ({ ...s, durationSec: Number(s.durationSec) })) } });
    setDirty(false);
  };

  return (
    <>
      {toastNode}
      <Link href="/video" className="text-sm font-semibold text-ultra hover:underline">Video and Reels Studio</Link>
      <header className="flex flex-wrap items-center gap-3 mt-2 mb-4">
        <h1 className="text-[26px] font-bold tracking-tight min-w-0 break-words">{project.title}</h1>
        <StatusBadge status={project.status} />
      </header>

      {project.workflowId && project.status === "planning" && <div className="mb-4"><WorkflowRun id={project.workflowId} agents={agents} onFinished={reload} /></div>}
      {project.status === "failed" && project.error && <div className="mb-4"><ErrorBanner error={project.error} /></div>}
      <div className="mb-3"><ErrorBanner error={actionError} /></div>

      {plan && (
        <div className="grid lg:grid-cols-[1.5fr_1fr] gap-4 items-start">
          <div className="space-y-4 min-w-0">
            <Panel title={`Storyboard: ${scenes.length} scenes, ${total} seconds`} action={<Button small variant="secondary" onClick={() => { setScenes([...scenes, { durationSec: 3, voiceover: "", onScreenText: "", visual: "" }]); setDirty(true); }}><Plus size={14} aria-hidden /> Add scene</Button>}>
              <ol className="space-y-4">
                {scenes.map((s, i) => (
                  <li key={i} className="border-l-[3px] border-ultra pl-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="font-semibold text-sm">Scene {i + 1}</p>
                      {scenes.length > 1 && <button aria-label={`Remove scene ${i + 1}`} onClick={() => { setScenes(scenes.filter((_, j) => j !== i)); setDirty(true); }} className="text-ink-3 hover:text-bad p-1"><Trash2 size={15} /></button>}
                    </div>
                    <div className="grid sm:grid-cols-[1fr_90px] gap-2">
                      <Field label="On-screen text"><Input value={s.onScreenText} onChange={(e) => updateScene(i, { onScreenText: e.target.value })} /></Field>
                      <Field label="Seconds"><Input type="number" min={1} max={30} value={s.durationSec} onChange={(e) => updateScene(i, { durationSec: e.target.value })} /></Field>
                    </div>
                    <Field label="Voice-over" className="mt-2"><Textarea rows={2} value={s.voiceover} onChange={(e) => updateScene(i, { voiceover: e.target.value })} /></Field>
                    <p className="text-sm text-ink-2 mt-1.5"><span className="font-semibold">Visual: </span>{s.visual}</p>
                    {s.aiPrompt && <p className="text-[13px] text-ink-3 mt-0.5 break-words"><span className="font-semibold">AI visual prompt: </span>{s.aiPrompt}</p>}
                    <Field label="Background image" className="mt-2">
                      <Select value={s.imageResourceId ?? ""} onChange={(e) => updateScene(i, { imageResourceId: e.target.value || null })}>
                        <option value="">Brand colors</option>
                        {images.map((im) => <option key={im.id} value={im.id}>{im.title}</option>)}
                      </Select>
                    </Field>
                  </li>
                ))}
              </ol>
              {dirty && <Button className="mt-4" busy={busy === "save"} onClick={() => run("save", saveScenes, "Storyboard saved")}>Save storyboard</Button>}
            </Panel>

            <Panel title="Production notes">
              <dl className="text-sm space-y-3">
                <div><dt className="font-semibold text-ink-2">Objective</dt><dd>{plan.objective}</dd></div>
                <div><dt className="font-semibold text-ink-2">Audience</dt><dd>{plan.audience}</dd></div>
                <div><dt className="font-semibold text-ink-2">Concept</dt><dd>{plan.concept}</dd></div>
                <div><dt className="font-semibold text-ink-2">Opening hook</dt><dd>{plan.hook}</dd></div>
                <div><dt className="font-semibold text-ink-2">Alternative hooks</dt><dd>{list(plan.alternativeHooks)}</dd></div>
                <div><dt className="font-semibold text-ink-2">Shot list</dt><dd>{list(plan.shotList)}</dd></div>
                <div><dt className="font-semibold text-ink-2">Editing instructions</dt><dd className="whitespace-pre-wrap">{plan.editingInstructions}</dd></div>
                <div><dt className="font-semibold text-ink-2">Music suggestion</dt><dd>{plan.musicSuggestion}</dd></div>
                <div><dt className="font-semibold text-ink-2">Social caption</dt><dd className="whitespace-pre-wrap">{plan.socialCaption}</dd></div>
                <div><dt className="font-semibold text-ink-2">Call to action</dt><dd>{plan.callToAction}</dd></div>
                <div><dt className="font-semibold text-ink-2">How to measure it</dt><dd>{list(plan.performanceMetrics)}</dd></div>
              </dl>
              {project.contentId && <Link href={`/content/${project.contentId}`} className="inline-block mt-3 text-sm font-semibold text-ultra hover:underline">Open the script in Content Studio</Link>}
            </Panel>
          </div>

          <aside className="space-y-4 min-w-0 lg:sticky lg:top-5">
            <Panel title="Render video">
              {project.status === "rendered" && project.outputResourceId ? (
                <div className="space-y-2">
                  <video data-testid="rendered-video" src={`/api/resources/${project.outputResourceId}/file`} controls className="w-full rounded-lg bg-ink max-h-[60vh]" />
                  <a href={`/api/resources/${project.outputResourceId}/file?download=1`}><Button variant="secondary" className="w-full"><Download size={15} aria-hidden /> Download MP4</Button></a>
                </div>
              ) : project.status === "rendering" ? (
                <Notice>Rendering your MP4. This usually takes under a minute.</Notice>
              ) : (
                <Notice tone="warn">No video file exists yet. This project is only a plan until you render it.</Notice>
              )}
              <div className="space-y-2.5 mt-3">
                <Field label="Shape">
                  <Select value={project.format} onChange={(e) => run("fmt", () => api(`/api/video/${id}`, { method: "PATCH", body: { format: e.target.value } }))}>
                    <option value="vertical">Reel or Short, 9:16</option>
                    <option value="square">Square, 1:1</option>
                    <option value="horizontal">YouTube, 16:9</option>
                  </Select>
                </Field>
                <Field label="Voice-over or music" hint={audio.length ? "The video ends with the last scene, even if the audio is longer." : <>No audio in the library yet. <Link href="/resources" className="underline">Upload an MP3, WAV or M4A</Link>. Without audio, the video is silent.</>}>
                  <Select value={project.audioResourceId ?? ""} onChange={(e) => run("aud", () => api(`/api/video/${id}`, { method: "PATCH", body: { audioResourceId: e.target.value || null } }))}>
                    <option value="">Silent</option>
                    {audio.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
                  </Select>
                </Field>
                <Button className="w-full" busy={busy === "render" || project.status === "rendering"} onClick={() => run("render", async () => { if (dirty) await saveScenes(); await api(`/api/video/${id}`, { method: "POST" }); })}>{project.status === "rendered" ? "Render again" : "Render MP4"}</Button>
                <a href={`/api/video/${id}/subtitles`} className="block text-center text-sm font-semibold text-ultra hover:underline">Download subtitles (.srt)</a>
              </div>
              <p className="text-[13px] text-ink-3 mt-3">Rendering builds a slide-style video from your text, images and audio with ffmpeg. It does not generate AI footage or speech.</p>
            </Panel>
          </aside>
        </div>
      )}
    </>
  );
}
