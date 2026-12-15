"use client";

// Ember's face on a brand's page: its live status, the stages of the work, and a feed of what it did.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowUp, Check, CircleDot, Sparkles, User } from "lucide-react";
import { api } from "@/lib/client";
import { AGENT_NAME } from "@/ads/agent-name";

export function AgentAvatar({ working, size = 40 }: { working: boolean; size?: number }) {
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center rounded-full bg-ultra text-white ${working ? "agent-live" : ""}`} style={{ width: size, height: size }} aria-hidden>
      <Sparkles size={size * 0.48} />
    </span>
  );
}

const STAGES = [
  { id: "brand", label: "Brand" },
  { id: "research", label: "Research" },
  { id: "creators", label: "Creators" },
  { id: "ads", label: "Ads" },
  { id: "launch", label: "Launch" },
  { id: "learn", label: "Learn" },
];

export function stageDone(p: any, ads: any[]): Record<string, boolean> {
  return {
    brand: Boolean(p.brand),
    research: Boolean(p.research),
    creators: p.creators?.length > 0,
    ads: ads.some((a) => a.status === "approved" || a.metaAdId),
    launch: ads.some((a) => a.metaAdId),
    learn: p.learnings?.length > 0,
  };
}

export function StageTracker({ done, current, onPick }: { done: Record<string, boolean>; current: string; onPick: (id: string) => void }) {
  return (
    <ol className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1" aria-label="Stages">
      {STAGES.map((s, i) => {
        const active = current === s.id;
        return (
          <li key={s.id} className="shrink-0">
            <button
              onClick={() => onPick(s.id === "learn" ? "launch" : s.id)}
              aria-current={active ? "step" : undefined}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] transition-colors ${active ? "border-ultra bg-ultra-soft text-white" : done[s.id] ? "border-line text-ink" : "border-line text-ink-3"} hover:border-ink-3`}
            >
              <span className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${done[s.id] ? "bg-ultra text-white" : "bg-plane-2 text-ink-3"}`}>{done[s.id] ? <Check size={12} /> : i + 1}</span>
              {s.label}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function LogLine({ e }: { e: any }) {
  if (e.kind === "user") {
    return (
      <li className="feed-in flex justify-end gap-2">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-plane-2 px-3 py-2 text-[14px]">{e.text}</p>
        <User size={16} className="mt-2 shrink-0 text-ink-3" aria-label="You" />
      </li>
    );
  }
  if (e.kind === "agent") {
    return (
      <li className="feed-in flex gap-2">
        <AgentAvatar working={false} size={22} />
        <p className="max-w-[85%] rounded-2xl rounded-tl-md border border-line bg-surface px-3 py-2 text-[14px]">{e.text}</p>
      </li>
    );
  }
  const Icon = e.kind === "done" ? Check : e.kind === "error" ? AlertTriangle : CircleDot;
  const tone = e.kind === "done" ? "text-good" : e.kind === "error" ? "text-bad" : "text-ink-3";
  return (
    <li className="feed-in flex gap-2.5 text-[13px] leading-snug">
      <Icon size={14} className={`mt-0.5 shrink-0 ${tone}`} aria-hidden />
      <span className={e.kind === "step" ? "text-ink-2" : e.kind === "error" ? "text-bad" : "text-ink"}>{e.text}</span>
      <time className="ml-auto shrink-0 text-[11px] text-ink-3">{time(e.at)}</time>
    </li>
  );
}

export function AgentConsole({ projectId, log, working, suggestions, onSent }: { projectId: string; log: any[]; working: boolean; suggestions: string[]; onSent: () => void }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [log.length]);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/ads/${projectId}/ask`, { body: { message: text } });
      setMessage("");
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col rounded-2xl border border-line bg-surface min-h-[420px] max-h-[calc(100dvh-140px)]" aria-label={`${AGENT_NAME} activity`}>
      <header className="flex items-center gap-2.5 border-b border-line px-4 py-3">
        <AgentAvatar working={working || busy} size={30} />
        <div className="min-w-0">
          <p className="font-semibold leading-tight">{AGENT_NAME}</p>
          <p className="text-[12px] text-ink-3">{working || busy ? "Working" : "Ready"} · ads agent on the CMO's team</p>
        </div>
      </header>
      <ul className="flex-1 overflow-y-auto space-y-2.5 px-4 py-3" aria-live="polite">
        {!log.length && <li className="text-[13px] text-ink-3">Everything {AGENT_NAME} does shows up here as it happens.</li>}
        {log.map((e, i) => <LogLine key={`${e.at}-${i}`} e={e} />)}
        {(working || busy) && (
          <li className="flex items-center gap-2 text-[13px] text-ink-3"><span className="flex gap-1">{[0, 1, 2].map((d) => <span key={d} className="h-1.5 w-1.5 rounded-full bg-ultra opacity-70 animate-pulse" style={{ animationDelay: `${d * 0.2}s` }} />)}</span> Working</li>
        )}
        <div ref={end} />
      </ul>
      <div className="border-t border-line p-3 space-y-2">
        {suggestions.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {suggestions.map((s) => <button key={s} onClick={() => send(s)} disabled={busy || working} className="shrink-0 rounded-full border border-line px-2.5 py-1 text-[12px] text-ink-2 hover:border-ultra hover:text-white disabled:opacity-50">{s}</button>)}
          </div>
        )}
        {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
        <form onSubmit={(e) => { e.preventDefault(); send(message); }} className="flex items-end gap-2">
          <label className="sr-only" htmlFor="agent-message">Tell {AGENT_NAME} what to do</label>
          <textarea
            id="agent-message"
            rows={1}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(message); } }}
            placeholder={working ? `${AGENT_NAME} is working…` : `Tell ${AGENT_NAME} what to make`}
            disabled={working}
            className="flex-1 resize-none rounded-2xl border border-line bg-[#0e0e10] px-3.5 py-2.5 text-[14px] placeholder:text-ink-3 focus:border-ultra focus:outline-none max-h-32"
          />
          <button type="submit" aria-label="Send" disabled={busy || working || !message.trim()} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ultra text-white disabled:opacity-40"><ArrowUp size={18} /></button>
        </form>
        <p className="text-[11px] text-ink-3">{AGENT_NAME} can research and make ads. Launching and spending always need you, on the Launch tab.</p>
      </div>
    </section>
  );
}
