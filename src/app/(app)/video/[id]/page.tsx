"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { Clapperboard, Copy, Download, ExternalLink, ImageIcon, Plus, Sparkles, Trash2, Upload } from "lucide-react";
import { puterVideo } from "@/lib/puter";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Loading, Notice, Panel, Select, StatusBadge, Textarea, useToast } from "@/components/ui";
import { useAgents, WorkflowRun } from "@/components/workflow";

const list = (items: string[] = []) => <ul className="list-disc pl-5 space-y-0.5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

export default function VideoProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const agents = useAgents();
  const { data: project, error, loading, reload } = useApi<any>(`/api/video/${id}`, { poll: (d) => (d && ["planning", "rendering"].includes(d.status) ? 1500 : false) });
  const { data: library, reload: reloadLibrary } = useApi<any[]>("/api/resources");
  const { data: voice } = useApi<any>("/api/voice");
  const { data: imageInfo } = useApi<any>("/api/images");
  const imagesReady = Boolean(imageInfo && !imageInfo.aiProblem);
  const { data: clipData, reload: reloadClips } = useApi<any>(`/api/video/${id}/clips`, { poll: (d) => (d?.clips?.some((c: any) => c.status === "generating") ? 5000 : false) });
  const { data: footage, reload: reloadFootage } = useApi<{ running: boolean }>(`/api/video/${id}/footage`, { poll: (d) => (d?.running ? 4000 : false) });
  const [footageWasRunning, setFootageWasRunning] = useState(false);
  const [clipPrompts, setClipPrompts] = useState<Record<number, string>>({});
  const [useImage, setUseImage] = useState<Record<number, boolean>>({});
  const [generatingCount, setGeneratingCount] = useState(0);
  const [scenes, setScenes] = useState<any[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();
  const [puterModel, setPuterModel] = useState("");

  useEffect(() => {
    if (project?.plan && !dirty) setScenes(project.plan.scenes);
  }, [project, dirty]);

  // When a clip finishes, the server puts it in its scene, so the project and library are read again.
  const generatingNow = clipData?.clips?.filter((c: any) => c.status === "generating").length ?? 0;
  useEffect(() => {
    if (generatingNow < generatingCount) { reload(); reloadLibrary(); }
    setGeneratingCount(generatingNow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generatingNow]);

  // While footage is being made, clips are followed; when it ends, the storyboard is read again.
  useEffect(() => {
    if (footage?.running) reloadClips();
    if (footageWasRunning && !footage?.running && !dirty) { reload(); reloadLibrary(); reloadClips(); }
    setFootageWasRunning(Boolean(footage?.running));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [footage]);

  if (loading && !project) return <Loading />;
  if (error && !project) return <ErrorBanner error={error} onRetry={reload} />;
  const images = library?.filter((r) => r.mimeType?.startsWith("image/")) ?? [];
  const audio = library?.filter((r) => r.mimeType?.startsWith("audio/")) ?? [];
  const videos = library?.filter((r) => r.mimeType?.startsWith("video/") && r.id !== project.outputResourceId) ?? [];
  const provider = clipData?.provider;
  const latestClip = (i: number) => clipData?.clips?.find((c: any) => c.sceneIndex === i);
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
  const generateClip = (i: number) =>
    run(`clip-${i}`, async () => {
      if (dirty) await saveScenes();
      const s = scenes[i];
      await api(`/api/video/${id}/clips`, { method: "POST", body: { sceneIndex: i, prompt: clipPrompts[i] ?? (s.aiPrompt || s.visual), useSceneImage: Boolean(useImage[i]) } });
      await reloadClips();
    }, "AI clip started. It usually takes a few minutes.");
  /** Uploads a clip made anywhere, such as a free web tool, and puts it straight into the scene. */
  const puterClip = (i: number) =>
    run(`puter-${i}`, async () => {
      const s = scenes[i];
      const file = await puterVideo(clipPrompts[i] ?? (s.aiPrompt || s.visual || s.onScreenText), puterModel.trim() || undefined);
      await uploadClipNow(i, file);
    }, "Puter clip added to this scene");
  const uploadClip = (i: number, file: File) => run(`upload-${i}`, () => uploadClipNow(i, file), "Clip added to this scene");
  const uploadClipNow = async (i: number, file: File) => {
      const form = new FormData();
      form.set("file", file);
      form.set("title", `${project.title}, scene ${i + 1} (uploaded clip)`);
      form.set("description", "Video clip uploaded for a storyboard scene.");
      form.set("category", "content");
      form.set("trustLevel", "ai_draft");
      const res = await api("/api/resources", { form });
      const next = scenes.map((s, j) => (j === i ? { ...s, clipResourceId: res.id } : s));
      await api(`/api/video/${id}`, { method: "PATCH", body: { scenes: next.map((s) => ({ ...s, durationSec: Number(s.durationSec) })) } });
      setScenes(next);
      setDirty(false);
      await reloadLibrary();
  };
  /** Puts your own photo, such as a product shot or screenshot, into a scene. It moves when rendered. */
  const uploadPhoto = (i: number, file: File) =>
    run(`photo-${i}`, async () => {
      const form = new FormData();
      form.set("file", file);
      form.set("title", `${project.title}, scene ${i + 1} (photo)`);
      form.set("description", "Photo uploaded for a storyboard scene.");
      form.set("category", "content");
      form.set("trustLevel", "verified_company");
      const res = await api("/api/resources", { form });
      const next = scenes.map((s, j) => (j === i ? { ...s, imageResourceId: res.id, clipResourceId: null } : s));
      await api(`/api/video/${id}`, { method: "PATCH", body: { scenes: next.map((s) => ({ ...s, durationSec: Number(s.durationSec) })) } });
      setScenes(next);
      setDirty(false);
      await reloadLibrary();
    }, "Photo added to this scene");
  const aiImage = (i: number) =>
    run(`aiimg-${i}`, async () => {
      if (dirty) await saveScenes();
      const s = scenes[i];
      await api(`/api/video/${id}/scene-image`, { body: { sceneIndex: i, prompt: clipPrompts[i] ?? (s.aiPrompt || s.visual || s.onScreenText) } });
      setDirty(false);
      await reload();
      await reloadLibrary();
    }, "AI image added to this scene");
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
                    <div className="grid sm:grid-cols-2 gap-2 mt-2">
                      <Field label="Background image">
                        <Select value={s.imageResourceId ?? ""} onChange={(e) => updateScene(i, { imageResourceId: e.target.value || null })}>
                          <option value="">Brand colors</option>
                          {images.map((im) => <option key={im.id} value={im.id}>{im.title}</option>)}
                        </Select>
                      </Field>
                      <Field label="Video clip" hint={s.clipResourceId ? "Plays instead of the image. Text and logo are added on top." : undefined}>
                        <Select value={s.clipResourceId ?? ""} onChange={(e) => updateScene(i, { clipResourceId: e.target.value || null })}>
                          <option value="">None, use the image</option>
                          {videos.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
                        </Select>
                      </Field>
                    </div>
                    {s.clipResourceId && <video src={`/api/resources/${s.clipResourceId}/file`} muted loop playsInline controls className="mt-2 w-full max-w-[260px] rounded-lg bg-ink" />}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#3a3a41] px-3 py-1 text-[13px] font-semibold hover:border-ink-3">
                        <ImageIcon size={14} aria-hidden /> {busy === `photo-${i}` ? "Uploading…" : "Upload photo"}
                        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy === `photo-${i}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadPhoto(i, f); e.target.value = ""; }} />
                      </label>
                      {imagesReady && <Button small variant="secondary" busy={busy === `aiimg-${i}`} onClick={() => aiImage(i)}><Sparkles size={14} aria-hidden /> AI image</Button>}
                      <span className="text-[12px] text-ink-3">Pictures move when rendered: slow zoom and pan, with animated text.</span>
                    </div>
                    <StockPicker projectId={id} sceneIndex={i} onUsed={async () => { setDirty(false); await reload(); await reloadLibrary(); toast("Stock clip added to this scene"); }} />
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer font-semibold text-ink-2">Make the clip with a free web tool, then upload it</summary>
                      <div className="mt-2 space-y-2">
                        <p className="text-[13px] text-ink-3">Copy the prompt, paste it into one of these sites, download the video, and upload it here. Each site gives some free videos; check its current limits and terms.</p>
                        <div className="flex flex-wrap gap-1.5">
                          <Button small variant="secondary" onClick={() => navigator.clipboard.writeText(clipPrompts[i] ?? (s.aiPrompt || s.visual || "")).then(() => toast("Prompt copied"))}><Copy size={14} aria-hidden /> Copy prompt</Button>
                          {[["Hailuo", "https://hailuoai.video"], ["Kling", "https://klingai.com"], ["PixVerse", "https://app.pixverse.ai"], ["Meta AI", "https://www.meta.ai"]].map(([name, href]) => (
                            <a key={name} href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1 text-[13px] font-semibold text-ink-2 hover:border-ink-3">{name} <ExternalLink size={12} aria-hidden /></a>
                          ))}
                        </div>
                        <div className="rounded-xl border border-line p-2.5 space-y-2">
                          <p className="text-[13px]"><strong>Make it with Puter</strong> <span className="text-ink-3">· runs Kling, Hailuo, Veo and others on your own Puter account. Puter asks you to sign in; its free allowance and prices are set by Puter.</span></p>
                          <div className="flex flex-wrap gap-2">
                            <Input value={puterModel} onChange={(e) => setPuterModel(e.target.value)} placeholder="Model (optional), e.g. kling/kling-2.5-turbo" aria-label="Puter video model" className="max-w-xs" />
                            <Button small busy={busy === `puter-${i}`} onClick={() => puterClip(i)}><Sparkles size={14} aria-hidden /> Make with Puter</Button>
                          </div>
                          {busy === `puter-${i}` && <p className="text-[12px] text-ink-3">Making the video. This can take a few minutes; keep this tab open.</p>}
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-ultra px-3 py-1.5 text-[13px] font-semibold text-white">
                          <Upload size={14} aria-hidden /> {busy === `upload-${i}` ? "Uploading…" : "Upload clip"}
                          <input type="file" accept="video/mp4,video/quicktime,video/webm" className="sr-only" disabled={busy === `upload-${i}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadClip(i, f); e.target.value = ""; }} />
                        </label>
                      </div>
                    </details>
                    {(() => {
                      const clip = latestClip(i);
                      if (!provider?.ready) return null;
                      return (
                        <details className="mt-2 text-sm" open={clip?.status === "generating" || undefined}>
                          <summary className="cursor-pointer font-semibold text-ultra">Generate an AI clip for this scene</summary>
                          <div className="mt-2 space-y-2">
                            <Field label="What the clip shows" hint="Describe the subject, the action and the camera. Text is added afterwards, so leave it out here.">
                              <Textarea rows={3} value={clipPrompts[i] ?? (s.aiPrompt || s.visual || "")} onChange={(e) => setClipPrompts({ ...clipPrompts, [i]: e.target.value })} />
                            </Field>
                            {provider.startImage && s.imageResourceId && (
                              <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(useImage[i])} onChange={() => setUseImage({ ...useImage, [i]: !useImage[i] })} /> Start from the background image</label>
                            )}
                            {clip?.status === "generating" ? (
                              <Notice>{clip.error ? `Waiting: ${clip.error}` : `Generating with ${clip.provider === "zhipu" ? "Zhipu BigModel" : clip.provider === "agnes" ? "Agnes AI" : provider.label}. This usually takes 1 to 5 minutes, and you can leave this page.`}</Notice>
                            ) : (
                              <Button small variant="secondary" busy={busy === `clip-${i}`} onClick={() => generateClip(i)}><Clapperboard size={14} aria-hidden /> {clip?.status === "done" ? "Generate another clip" : "Generate AI clip"}</Button>
                            )}
                            {clip?.status === "failed" && <ErrorBanner error={clip.error} />}
                            <p className="text-[13px] text-ink-3">Uses {provider.label}, model {provider.model}. {provider.cost}</p>
                          </div>
                        </details>
                      );
                    })()}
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
                <Field label="AI voice-over" hint={!voice?.installed ? <>Reads each scene's voice-over line aloud, with captions. <Link href="/settings" className="underline">Download the free voice in Settings</Link> first.</> : "Reads each scene's voice-over line aloud, with captions. A scene gets longer if its line needs more time."}>
                  <Select disabled={!voice?.installed} value={project.voice ?? ""} onChange={(e) => run("voice", () => api(`/api/video/${id}`, { method: "PATCH", body: { voice: e.target.value || null } }))}>
                    <option value="">{project.audioResourceId ? "Off, because you chose your own audio" : `Default from Settings (${voice?.voices.find((v: any) => v.id === voice.voice)?.label ?? "no voice-over"})`}</option>
                    <option value="none">No voice-over</option>
                    {voice?.voices.map((v: any) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </Select>
                </Field>
                <Field label="Your own audio or music" hint={audio.length ? "The video ends with the last scene, even if the audio is longer. With an AI voice chosen too, this plays quietly under it." : <>No audio in the library yet. <Link href="/resources" className="underline">Upload an MP3, WAV or M4A</Link>. Without audio or a voice, the video is silent.</>}>
                  <Select value={project.audioResourceId ?? ""} onChange={(e) => run("aud", () => api(`/api/video/${id}`, { method: "PATCH", body: { audioResourceId: e.target.value || null } }))}>
                    <option value="">None</option>
                    {audio.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
                  </Select>
                </Field>
                {imagesReady && (
                  <Button className="w-full mb-2" variant="secondary" busy={busy === "aiall"} onClick={() => {
                    const empty = scenes.map((s, i) => (!s.imageResourceId && !s.clipResourceId ? i : -1)).filter((i) => i >= 0);
                    if (!empty.length) return toast("Every scene already has a picture or clip.");
                    if (!confirm(`Make ${empty.length} AI image(s), one for each empty scene? Your image provider may charge per image.`)) return;
                    run("aiall", async () => {
                      if (dirty) await saveScenes();
                      for (const i of empty) {
                        const s = scenes[i];
                        await api(`/api/video/${id}/scene-image`, { body: { sceneIndex: i, prompt: clipPrompts[i] ?? (s.aiPrompt || s.visual || s.onScreenText) } });
                      }
                      setDirty(false);
                      await reloadLibrary();
                    }, "AI images added. Render to see them move.");
                  }}><Sparkles size={14} aria-hidden /> AI images for empty scenes</Button>
                )}
                <Button className="w-full mb-2" busy={busy === "footage" || Boolean(footage?.running)} onClick={() => run("footage", async () => {
                  if (dirty) await saveScenes();
                  setDirty(false);
                  await api(`/api/video/${id}/footage`, { method: "POST" });
                  await reloadFootage();
                }, "Making footage for every empty scene. AI clips first, then free stock video for any that are late.")}><Sparkles size={14} aria-hidden /> {footage?.running ? "Making footage for all scenes…" : "Make footage for all scenes"}</Button>
                {footage?.running && <p className="text-[13px] text-ink-3 mb-2">AI clips take a few minutes. You can leave this page; scenes fill in by themselves, and stock video covers any clip that is not ready within 15 minutes.</p>}
                <Button className="w-full mb-2" variant="secondary" busy={busy === "fill"} onClick={() => run("fill", async () => {
                  if (dirty) await saveScenes();
                  const r = await api(`/api/video/${id}/stock`, { body: { fillAll: true } });
                  setDirty(false);
                  await reloadLibrary();
                  toast(r.filled.length ? `Stock clips added to scene ${r.filled.join(", ")}${r.missed.length ? `. Nothing matched scene ${r.missed.join(", ")}` : ""}` : "Every scene already has footage, or nothing matched.");
                })}>Fill empty scenes with free stock video</Button>
                <Button className="w-full" busy={busy === "render" || project.status === "rendering"} onClick={() => run("render", async () => { if (dirty) await saveScenes(); await api(`/api/video/${id}`, { method: "POST" }); })}>{project.status === "rendered" ? "Render again" : "Render MP4"}</Button>
                <a href={`/api/video/${id}/subtitles`} className="block text-center text-sm font-semibold text-ultra hover:underline">Download subtitles (.srt)</a>
              </div>
              <p className="text-[13px] text-ink-3 mt-3">Rendering joins your scenes with ffmpeg. Scenes with a video clip play that footage, and the others use their image. It does not generate speech, so add voice-over as audio.</p>
              {provider && !provider.ready && <p className="text-[13px] text-ink-3 mt-2">To make AI clips for scenes, add an AI video provider in <Link href="/settings" className="underline">Settings</Link>.</p>}
            </Panel>
          </aside>
        </div>
      )}
    </>
  );
}

/** Searches free Pexels footage for one scene and puts the chosen clip in it. */
function StockPicker({ projectId, sceneIndex, onUsed }: { projectId: string; sceneIndex: number; onUsed: () => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<any[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  async function search(q = query) {
    setBusy("search");
    setError(null);
    try {
      const r = await api(`/api/video/${projectId}/stock?scene=${sceneIndex}&q=${encodeURIComponent(q)}`);
      setQuery(r.query);
      setResults(r.results);
      setSource(r.source);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }
  const [source, setSource] = useState<string | null>(null);
  async function use(videoId: number, from: string) {
    setBusy(`use-${videoId}`);
    setError(null);
    try {
      await api(`/api/video/${projectId}/stock`, { body: { sceneIndex, videoId, source: from } });
      await onUsed();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }
  return (
    <details className="mt-2 text-sm" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !results) search(""); }}>
      <summary className="cursor-pointer font-semibold text-ink-2">Use free stock video</summary>
      <div className="mt-2 space-y-2">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="factory worker, laboratory, doctor training" aria-label="What the footage shows" />
          <Button small type="submit" variant="secondary" busy={busy === "search"}>Search</Button>
        </form>
        <ErrorBanner error={error} />
        {results && !results.length && <p className="text-[13px] text-ink-3">Nothing found. Try two or three simple words.</p>}
        {results && results.length > 0 && (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {results.map((r) => (
              <button key={r.id} type="button" onClick={() => use(r.id, r.source)} disabled={Boolean(busy)} className="group relative overflow-hidden rounded-lg border border-line text-left disabled:opacity-60" title={`Use this clip by ${r.author}`}>
                <img src={r.thumbnail} alt={`Stock video by ${r.author}`} className="aspect-[9/16] w-full object-cover" loading="lazy" />
                <span className="absolute bottom-0 inset-x-0 bg-black/70 px-1.5 py-1 text-[11px]">{busy === `use-${r.id}` ? "Adding…" : `${r.duration}s · ${r.author}`}</span>
              </button>
            ))}
          </div>
        )}
        <p className="text-[12px] text-ink-3">Videos from {source === "pexels" ? <a className="underline" href="https://www.pexels.com" target="_blank" rel="noreferrer">Pexels</a> : <a className="underline" href="https://pixabay.com/videos/" target="_blank" rel="noreferrer">Pixabay</a>}. Each saved clip credits its creator in the library.{source === "pixabay" ? " Most Pixabay footage is wide; it is cropped to fill the frame." : ""}</p>
      </div>
    </details>
  );
}
