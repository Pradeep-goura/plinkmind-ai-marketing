"use client";

import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Notice, Panel, Select } from "@/components/ui";

/** Chooses the voice for new videos, and downloads the voice files the first time. */
export function VoiceSettings({ toast }: { toast: (text: string) => void }) {
  const { data, reload } = useApi<any>("/api/voice", { poll: (d) => (d?.installing ? 3000 : false) });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [sample, setSample] = useState<string | null>(null);
  if (!data) return null;
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try { await work(); } catch (err) { setError(err); } finally { setBusy(null); }
  };
  const play = () => run("sample", async () => {
    const res = await fetch(`/api/voice/sample?voice=${data.voice}`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? "The sample could not be made.");
    if (sample) URL.revokeObjectURL(sample);
    setSample(URL.createObjectURL(await res.blob()));
  });
  return (
    <Panel title="Voice-over and captions">
      <div className="space-y-3">
        <Notice>Reels and videos can speak, with captions that follow the voice. The voice is made on this computer: free, no account and no limit. English voices sound better than the Hindi ones, so listen to a sample first. It is an AI voice, so say so where a platform asks.</Notice>
        {error != null && <ErrorBanner error={error} />}
        {!data.installed ? (
          <>
            <p className="text-sm">The voice files are not on this computer yet. They are a one-time download of {data.downloadMb} MB from Hugging Face (Kokoro, Apache 2.0 licence).</p>
            {data.error && <ErrorBanner error={new Error(data.error)} />}
            <Button type="button" busy={data.installing || busy === "install"} onClick={() => run("install", async () => { await api("/api/voice", { method: "POST", body: { action: "install" } }); await reload(); })}>{data.installing ? "Downloading" : "Download voice files"}</Button>
          </>
        ) : (
          <>
            <Field label="Voice for new videos" hint="You can choose another voice for one video in Video Studio.">
              <Select value={data.voice} onChange={(e) => { const voice = e.target.value; setSample(null); run("voice", async () => { await api("/api/voice", { method: "POST", body: { voice } }); await reload(); toast(voice ? "Voice saved" : "Voice-over turned off"); }); }}>
                <option value="">No voice-over</option>
                {data.voices.map((v: any) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </Select>
            </Field>
            {data.voice && <Button type="button" variant="secondary" busy={busy === "sample"} onClick={play}>Listen to a sample</Button>}
            {sample && <audio controls autoPlay src={sample} className="w-full" />}
          </>
        )}
      </div>
    </Panel>
  );
}
