"use client";

import Link from "next/link";
import { AlertTriangle, Check, Inbox, Loader2 } from "lucide-react";
import dynamic from "next/dynamic";
import { createContext, forwardRef, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { api, ClientError, showToast, TOAST, type ToastMessage } from "@/lib/client";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; busy?: boolean; small?: boolean };

const VARIANTS = {
  primary: "bg-ultra text-white hover:bg-ultra-dark shadow-[0_6px_24px_-10px_rgba(200,16,46,0.8)]",
  secondary: "bg-transparent text-ink border border-line-strong hover:border-ink-3 hover:bg-plane-2",
  ghost: "text-ink-2 hover:bg-plane-2",
  danger: "bg-surface text-bad border border-line hover:bg-bad-soft",
};

export function Button({ variant = "primary", busy, small, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      className={cx("inline-flex items-center justify-center gap-1.5 rounded-full font-semibold transition-colors disabled:opacity-55 disabled:cursor-not-allowed", small ? "px-3 py-1 text-[13px]" : "px-5 py-2.5 text-sm", VARIANTS[variant], className)}
      {...rest}
    >
      {busy && <Loader2 size={15} className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

const fieldClass = "w-full rounded-xl border border-line bg-field px-3 py-2 text-[15px] text-ink placeholder:text-ink-3 focus:border-ultra focus:outline-none focus:ring-1 focus:ring-ultra";

/** What the server said about each field of a form, and which fields show it themselves. */
const FormErrorContext = createContext<{ fields: Record<string, string>; allShown: boolean }>({ fields: {}, allShown: false });
/** Set by a Field with an error, so the input inside it is marked and points at the message. */
const InvalidContext = createContext<string | null>(null);

/** Put around a form: a Field with a matching `name` then shows its own error. `names` lists those fields. */
export function FormErrors({ error, names, children }: { error: unknown; names: string[]; children: ReactNode }) {
  const fields = (error instanceof ClientError && error.fields) || {};
  const keys = Object.keys(fields);
  return <FormErrorContext.Provider value={{ fields, allShown: keys.length > 0 && keys.every((k) => names.includes(k)) }}>{children}</FormErrorContext.Provider>;
}

function useInvalid() {
  const id = useContext(InvalidContext);
  return id ? { "aria-invalid": true, "aria-describedby": id } : {};
}
const invalidClass = "aria-invalid:border-bad";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cx(fieldClass, invalidClass, className)} {...useInvalid()} {...p} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cx(fieldClass, invalidClass, "leading-relaxed", className)} {...useInvalid()} {...p} />;
});
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(fieldClass, invalidClass, className)} {...useInvalid()} {...p}>{children}</select>;
}

export function Field({ label, hint, children, className, name, error }: { label: string; hint?: ReactNode; children: ReactNode; className?: string; name?: string; error?: string }) {
  const errorId = useId();
  const { fields } = useContext(FormErrorContext);
  const problem = error ?? (name ? fields[name] : undefined);
  return (
    <label className={cx("block", className)}>
      <span className="block text-[13px] font-semibold text-ink-2 mb-1">{label}</span>
      <InvalidContext.Provider value={problem ? errorId : null}>{children}</InvalidContext.Provider>
      {problem && <span id={errorId} className="block text-[13px] font-medium text-bad mt-1">{problem}</span>}
      {hint && <span className="block text-[13px] text-ink-3 mt-1">{hint}</span>}
    </label>
  );
}

export function Panel({ title, action, children, className, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx("bg-surface rounded-2xl border border-line min-w-0", !flush && "p-4 sm:p-5", className)}>
      {(title || action) && (
        <div className={cx("flex items-center justify-between gap-3 flex-wrap", flush ? "px-4 sm:px-5 pt-4 pb-3" : "mb-3")}>
          {title && <h2 className="text-[17px] font-semibold tracking-tight">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div className="max-w-2xl">
        <h1 className="text-[34px] sm:text-[46px] font-light tracking-tight">{title}</h1>
        {description && <p className="text-ink-2 mt-1">{description}</p>}
      </div>
      {action}
    </header>
  );
}

export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { allShown } = useContext(FormErrorContext);
  if (!error) return null;
  // The fields say what is wrong, so here it is enough to say that something is.
  const message = allShown && error instanceof ClientError && error.fields ? "Check the marked fields and try again." : error instanceof Error ? error.message : String(error);
  const code = error instanceof ClientError ? error.code : undefined;
  const needsSetup = code === "LLM_NOT_CONFIGURED" || code === "LLM_AUTH" || code === "IMAGE_NOT_CONFIGURED" || code === "VIDEO_NOT_CONFIGURED";
  return (
    <div role="alert" className="flex gap-2.5 items-start rounded-lg bg-bad-soft text-bad px-3 py-2.5 text-sm">
      <AlertTriangle size={17} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 overflow-wrap-anywhere">
        <p className="break-words">{message}</p>
        <div className="flex gap-3 mt-1 empty:hidden">
          {needsSetup && <Link href="/settings" className="font-semibold underline">Open Settings</Link>}
          {onRetry && <button className="font-semibold underline" onClick={onRetry}>Try again</button>}
        </div>
      </div>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "good"; children: ReactNode }) {
  const tones = { info: "bg-ultra-soft text-ink", warn: "bg-warn-soft text-warn", good: "bg-good-soft text-good" };
  return <div className={cx("rounded-lg px-3 py-2.5 text-sm", tones[tone])}>{children}</div>;
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-2 text-ink-3 py-8 justify-center">
      <Loader2 size={18} className="spinner" aria-hidden /> {label}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="text-center py-9 px-4">
      <Inbox size={26} className="mx-auto text-ink-3" aria-hidden />
      <p className="font-semibold mt-2">{title}</p>
      {children && <p className="text-ink-2 text-sm mt-1 max-w-md mx-auto">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

const STATUS: Record<string, { label: string; className: string }> = {
  PENDING: { label: "Waiting", className: "bg-idle-soft text-idle" },
  RUNNING: { label: "Running", className: "bg-ultra-soft text-ultra-text" },
  REVIEW: { label: "In review", className: "bg-warn-soft text-warn" },
  COMPLETED: { label: "Completed", className: "bg-good-soft text-good" },
  FAILED: { label: "Failed", className: "bg-bad-soft text-bad" },
  CANCELLED: { label: "Cancelled", className: "bg-idle-soft text-idle" },
  draft: { label: "Draft", className: "bg-idle-soft text-idle" },
  review: { label: "In review", className: "bg-warn-soft text-warn" },
  approved: { label: "Approved", className: "bg-good-soft text-good" },
  unpublished: { label: "Not published", className: "bg-idle-soft text-idle" },
  scheduled: { label: "Scheduled", className: "bg-ultra-soft text-ultra-text" },
  handed_off: { label: "Sent to webhook", className: "bg-warn-soft text-warn" },
  published: { label: "Published", className: "bg-good-soft text-good" },
  active: { label: "Active", className: "bg-good-soft text-good" },
  paused: { label: "Paused", className: "bg-warn-soft text-warn" },
  completed: { label: "Completed", className: "bg-idle-soft text-idle" },
  planning: { label: "Writing plan", className: "bg-ultra-soft text-ultra-text" },
  planned: { label: "Plan ready, not rendered", className: "bg-warn-soft text-warn" },
  rendering: { label: "Rendering", className: "bg-ultra-soft text-ultra-text" },
  rendered: { label: "Video ready", className: "bg-good-soft text-good" },
  failed: { label: "Failed", className: "bg-bad-soft text-bad" },
  connected: { label: "Connected", className: "bg-good-soft text-good" },
  ready: { label: "Set up, not tested", className: "bg-warn-soft text-warn" },
  not_configured: { label: "Needs setup", className: "bg-idle-soft text-idle" },
  not_built: { label: "Not available yet", className: "bg-plane-2 text-ink-2" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, className: "bg-idle-soft text-idle" };
  return <span className={cx("inline-block whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold", s.className)}>{s.label}</span>;
}

export const TRUST_LABELS: Record<string, string> = {
  verified_company: "Verified company information",
  external_research: "External research",
  unverified_assumption: "Unverified assumption",
  ai_draft: "AI-generated draft",
  approved_brand: "Approved brand asset",
  published: "Published content",
};
const TRUST_STYLE: Record<string, string> = {
  verified_company: "bg-good-soft text-good",
  approved_brand: "bg-good-soft text-good",
  external_research: "bg-ultra-soft text-ultra-text",
  unverified_assumption: "bg-warn-soft text-warn",
  ai_draft: "bg-idle-soft text-idle",
  published: "bg-good-soft text-good",
};
export function TrustBadge({ level }: { level: string }) {
  return <span className={cx("inline-block rounded-md px-1.5 py-0.5 text-xs font-semibold", TRUST_STYLE[level])}>{TRUST_LABELS[level] ?? level}</span>;
}

export type AgentLite = { id: string; name: string; color: string };

function monogram(name: string) {
  const words = name.replace(/\band\b/gi, "").split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
}

export function AgentToken({ agent, status, size = 30, title }: { agent?: AgentLite; status?: string; size?: number; title?: string }) {
  const done = status === "COMPLETED";
  const waiting = status === "PENDING" || status === "CANCELLED";
  const failed = status === "FAILED";
  const review = status === "REVIEW";
  const name = agent?.name ?? "Agent";
  return (
    <span
      title={title ?? `${name}${status ? `: ${STATUS[status]?.label ?? status}` : ""}`}
      className={cx("relative inline-flex items-center justify-center rounded-[30%] font-bold text-white shrink-0 select-none", status === "RUNNING" && "token-running")}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.36,
        background: waiting ? "transparent" : failed ? "var(--bad)" : (agent?.color ?? "#475569"),
        color: waiting ? "var(--ink-3)" : "#fff",
        border: waiting ? "1.5px dashed var(--ink-3)" : undefined,
      }}
    >
      {monogram(name)}
      {done && (
        <span className="absolute -right-1 -bottom-1 bg-good text-white rounded-full p-[1px] ring-2 ring-surface" aria-hidden>
          <Check size={Math.max(9, size * 0.3)} strokeWidth={3.5} />
        </span>
      )}
      {review && <span className="absolute -right-1 -bottom-1 size-2.5 bg-warn rounded-full ring-2 ring-surface" aria-hidden />}
    </span>
  );
}

/** The chain of agents working on a workflow, with live state. */
export function RelayTrack({ steps, agents, size = 28 }: { steps: { agentId: string; status: string; title?: string }[]; agents: AgentLite[]; size?: number }) {
  if (!steps.length) return <span className="text-sm text-ink-3">Commander is planning</span>;
  return (
    <ol className="flex flex-wrap items-center gap-y-2" aria-label="Workflow steps">
      {steps.map((s, i) => (
        <li key={i} className="flex items-center">
          {i > 0 && <span aria-hidden className={cx("w-3 sm:w-4 h-0.5", steps[i - 1].status === "COMPLETED" ? "bg-good" : "bg-line")} />}
          <AgentToken agent={agents.find((a) => a.id === s.agentId)} status={s.status} size={size} title={s.title ? `${s.title}: ${STATUS[s.status]?.label ?? s.status}` : undefined} />
        </li>
      ))}
    </ol>
  );
}

/** The Markdown reader is large and few pages need it, so it loads on its own when one does. */
export const Markdown = dynamic(() => import("./markdown"), { loading: () => <span className="text-ink-3 text-sm">Loading…</span> });

export const useToast = () => ({ toast: showToast });

/** Shows the messages from showToast. One per page frame. Screen readers read it because the box is always there. */
export function Toaster() {
  const [message, setMessage] = useState<(ToastMessage & { key: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const count = useRef(0);
  useEffect(() => {
    const show = (e: Event) => setMessage({ ...(e as CustomEvent<ToastMessage>).detail, key: ++count.current });
    window.addEventListener(TOAST, show);
    return () => window.removeEventListener(TOAST, show);
  }, []);
  useEffect(() => {
    if (!message || busy) return;
    const key = message.key;
    const t = setTimeout(() => setMessage((m) => (m?.key === key ? null : m)), message.undo ? 10000 : 3500);
    return () => clearTimeout(t);
  }, [message, busy]);

  async function undo(m: ToastMessage) {
    setBusy(true);
    try {
      const { label } = await api<{ label: string }>(`/api/trash/${m.undo}`, { method: "POST" });
      showToast(`${label} is back`);
      await m.onUndone?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "It could not be restored.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status" aria-live="polite" className="fixed z-50 bottom-4 left-1/2 -translate-x-1/2 max-w-[90vw]">
      {message && (
        <div className="flex items-center gap-3 bg-ink text-plane rounded-lg px-3.5 py-2 text-sm shadow-lg">
          <span className="min-w-0 break-words">{message.text}</span>
          {message.undo && <button type="button" disabled={busy} onClick={() => undo(message)} className="font-semibold underline disabled:opacity-60">Undo</button>}
        </div>
      )}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line mb-4 -mx-1 px-1">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)} className={cx("whitespace-nowrap px-3 py-2 text-sm font-semibold border-b-2 -mb-px", value === t.id ? "border-ultra text-ultra" : "border-transparent text-ink-2 hover:text-ink")}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
