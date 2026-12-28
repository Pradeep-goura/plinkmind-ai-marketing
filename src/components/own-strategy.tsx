"use client";

// The owner's own marketing strategy, typed or read from a file. Optional: without one the team writes its own.
import { useEffect, useState } from "react";
import { ChevronDown, FileUp } from "lucide-react";
import { api, showToast, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Loading, Notice, Textarea } from "@/components/ui";

type Data = { text: string; company: string; max: number };

/** `company` is the id chosen next to the goal; empty means the workspace's own. */
export function OwnStrategy({ company, startOpen }: { company: string; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  // Once opened the form stays, so closing it does not lose what was typed.
  const [opened, setOpened] = useState(startOpen);
  const { data, error, reload } = useApi<Data>(`/api/strategy${company ? `?company=${encodeURIComponent(company)}` : ""}`);
  return (
    <details id="strategy" open={open} onToggle={(e) => { setOpen(e.currentTarget.open); if (e.currentTarget.open) setOpened(true); }} className="group mb-4 rounded-2xl border border-line bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span>Your own marketing strategy <span className="font-normal text-ink-3">· {data?.text ? `the team follows it for ${data.company}` : "optional"}</span></span>
        <ChevronDown size={16} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      {opened && (
        <div className="border-t border-line p-4">
          {error ? <ErrorBanner error={error} onRetry={reload} /> : data ? <StrategyForm key={`${company}:${data.text}`} company={company} data={data} onSaved={reload} /> : <Loading />}
        </div>
      )}
    </details>
  );
}

function StrategyForm({ company, data, onSaved }: { company: string; data: Data; onSaved: () => Promise<unknown> }) {
  const [text, setText] = useState(data.text);
  const [cut, setCut] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const dirty = text.trim() !== data.text;
  // A strategy takes time to write, so leaving with unsaved text asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function run(key: string, work: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }
  const save = (value: string) => run(value ? "save" : "remove", async () => {
    await api("/api/strategy", { method: "PUT", body: { company: company || null, text: value } });
    showToast(value ? "Strategy saved. New work follows it." : "Strategy removed");
    await onSaved();
  });

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(text.trim()); }}>
      <p className="text-sm text-ink-2">If you already have a strategy for {data.company}, give it here and the whole team follows it. Leave it empty and the team writes its own.</p>
      <Field label={`Strategy for ${data.company}`} hint={`${text.length.toLocaleString("en-IN")} of ${data.max.toLocaleString("en-IN")} characters. Any language. Do not add passwords or private customer details, because your AI provider reads this.`}>
        <Textarea rows={9} maxLength={data.max} value={text} onChange={(e) => setText(e.target.value)} placeholder="Who we sell to, what makes us different, our main message, which channels, what we offer, and what to do each month" />
      </Field>
      {cut && <Notice tone="warn">The file was longer than {data.max.toLocaleString("en-IN")} characters, so only the first part is here. Check that the important parts are in it.</Notice>}
      <ErrorBanner error={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" busy={busy === "save"} disabled={!dirty || !text.trim() || busy !== null}>Save strategy</Button>
        <label className={`inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-sm font-semibold focus-within:border-ultra ${busy ? "opacity-50" : "cursor-pointer hover:border-ink-3"}`}>
          <FileUp size={15} aria-hidden /> {busy === "file" ? "Reading" : "Read from a file"}
          <input type="file" accept=".pdf,.docx,.txt,.md" className="sr-only" disabled={busy !== null} aria-label="Read the strategy from a PDF, Word or text file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file || (text.trim() && !confirm("Replace the text above with the file's text?"))) return;
              const form = new FormData();
              form.set("file", file);
              void run("file", async () => {
                const res = await api<{ text: string; cut: boolean }>("/api/strategy/file", { method: "POST", form });
                setText(res.text);
                setCut(res.cut);
              });
            }} />
        </label>
        {data.text && <Button variant="ghost" busy={busy === "remove"} disabled={busy !== null} onClick={() => { if (confirm("Remove your strategy? The team writes its own again.")) void save(""); }}>Remove</Button>}
      </div>
    </form>
  );
}
