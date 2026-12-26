"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUp, Check, CheckCircle2, ChevronDown, Circle, ExternalLink } from "lucide-react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, FormErrors, Input, Loading, Notice, Panel, Textarea } from "@/components/ui";
import { SETUP_CHANGED, SKIP_SETUP_KEY, type SetupData, type SetupItem } from "@/lib/setup-client";

/** The free choices offered here. The server fills in the model and address. Others are in Settings. */
const PROVIDERS = [
  { id: "gemini", label: "Google Gemini", note: "Free, no card. Best to start with.", keyUrl: "https://aistudio.google.com/apikey", privacy: "On the free plan Google may use what you send to improve its products, so leave out confidential material." },
  { id: "groq", label: "Groq", note: "Free, no card. Very fast, smaller limits.", keyUrl: "https://console.groq.com/keys", privacy: "" },
];

const GOALS = ["Get more people to visit our website this week", "Make one reel and two posts about what we do", "Plan our posts for the next 7 days"];

function Extra({ item }: { item: SetupItem }) {
  const Icon = item.done ? CheckCircle2 : Circle;
  return (
    <li className="flex items-center gap-3 px-4 sm:px-5 py-3" data-testid={`setup-${item.id}`} data-done={item.done ? "true" : "false"}>
      <Icon size={18} className={item.done ? "text-good shrink-0" : "text-ink-3 shrink-0"} aria-hidden />
      <p className="min-w-0 flex-1 text-[15px]">
        {item.label}
        {item.done && <span className="text-[13px] text-ink-3"> · {item.fromServer ? "Done, from server settings" : "Done"}</span>}
      </p>
      <Link href={item.href} className="text-sm font-semibold text-ultra hover:underline whitespace-nowrap">{item.done ? "Change" : "Add"}</Link>
    </li>
  );
}

function StartForm({ needs, onDone }: { needs: { company: boolean; ai: boolean }; onDone: (note: string | null) => Promise<unknown> }) {
  const [website, setWebsite] = useState("");
  const [provider, setProvider] = useState(PROVIDERS[0]);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api("/api/setup", { body: { ...(needs.company ? { website } : {}), ...(needs.ai ? { provider: provider.id, apiKey } : {}) } });
      await onDone(res.note);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <form onSubmit={submit} className="space-y-6">
        <FormErrors error={error} names={["website", "apiKey"]}>
        {needs.company && (
          <Field label="Your website" name="website" hint="The team reads it to learn what you sell, who buys it and your colours.">
            <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="yourcompany.com" autoComplete="url" inputMode="url" required maxLength={300} />
          </Field>
        )}
        {needs.ai && (
          <div className="space-y-3">
            <fieldset>
              <legend className="block text-[13px] font-semibold text-ink-2 mb-1">Your AI</legend>
              <div className="grid sm:grid-cols-2 gap-2">
                {PROVIDERS.map((p) => (
                  <label key={p.id} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 focus-within:border-ultra ${provider.id === p.id ? "border-ultra bg-ultra-soft" : "border-line"}`}>
                    <input type="radio" name="provider" className="mt-1" checked={provider.id === p.id} onChange={() => setProvider(p)} />
                    <span><span className="block font-semibold">{p.label}</span><span className="block text-[13px] text-ink-2">{p.note}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label={`${provider.label} key`} name="apiKey" hint={provider.privacy || undefined}>
              <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Paste the key here" autoComplete="off" required maxLength={500} />
            </Field>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <a href={provider.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-ultra hover:underline">Get a free key <ExternalLink size={13} aria-hidden /></a>
              <Link href="/settings?tab=ai" className="text-ink-2 hover:underline">Use another AI</Link>
            </div>
          </div>
        )}
        <ErrorBanner error={error} />
        <Button type="submit" busy={busy}>{busy && needs.ai ? "Checking the key" : "Start"}</Button>
        </FormErrors>
      </form>
    </Panel>
  );
}

/** Shown when the company's website did not answer, so a typing mistake is corrected on the spot. */
function FixWebsite({ brand, onDone }: { brand: any; onDone: () => Promise<unknown> }) {
  const [url, setUrl] = useState<string>(brand.url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const reason = /ENOTFOUND|EAI_AGAIN/.test(brand.error ?? "") ? "No website answers at this address. Check the spelling." : brand.error ?? "The website did not answer.";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/ads/${brand.id}/scan`, { body: { url } });
      await onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <form onSubmit={submit} className="space-y-3">
        <Notice tone="warn">{reason}</Notice>
        <Field label="Your website">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" required maxLength={300} />
        </Field>
        <ErrorBanner error={error} />
        <Button type="submit" busy={busy}>Try again</Button>
      </form>
    </Panel>
  );
}

function FirstGoal() {
  const router = useRouter();
  // While the website is being read this follows along, but nobody has to wait for it: a goal does the waiting.
  const { data: brands, loading, reload } = useApi<any[]>("/api/ads", { poll: (d) => (d?.[0]?.status === "scanning" ? 2500 : false) });
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // With several companies the CMO works out from the goal which one it is for.
  const brand = brands?.length === 1 ? brands[0] : null;
  const known = Boolean(brand?.brand);
  // The menu takes the company's name once it is known.
  useEffect(() => {
    if (known) window.dispatchEvent(new Event(SETUP_CHANGED));
  }, [known]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/cmo", { body: { goal, adProjectId: brand?.id ?? null } });
      router.push("/cmo");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  if (loading && !brands) return <Loading />;
  const title = (text: string) => <h1 className="text-[34px] font-light leading-tight tracking-tight">{text}</h1>;
  if (brand && !known && brand.status === "failed") return <div className="space-y-5">{title("Check your website address")}<FixWebsite brand={brand} onDone={reload} /></div>;

  return (
    <div className="space-y-4">
      {title("You are ready")}
      {brand && (
        <p role="status" className="flex items-start gap-2 text-ink-2">
          {known ? <><Check size={18} className="mt-0.5 shrink-0 text-good" aria-hidden /><span><strong className="text-ink">{brand.name}</strong>: {brand.brand.oneLiner}</span></> : <span>Reading {brand.name} now. You can type your goal already.</span>}
        </p>
      )}
      <Panel>
        <form onSubmit={submit} className="space-y-3">
          <Field label="What should the team do first?">
            <Textarea rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={GOALS[0]} required minLength={5} maxLength={1000} />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {GOALS.map((g) => <button key={g} type="button" onClick={() => setGoal(g)} className="rounded-full border border-line px-2.5 py-1 text-[13px] text-ink-2 hover:border-ultra">{g}</button>)}
          </div>
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy} disabled={goal.trim().length < 5}><ArrowUp size={16} aria-hidden /> Give to the team</Button>
          <p className="text-[13px] text-ink-3">The team plans and makes it by itself. Money is never spent without your yes. To approve every plan first, change <Link href="/settings?tab=cmo" className="underline">how it works</Link>.</p>
        </form>
      </Panel>
    </div>
  );
}

export default function SetupPage() {
  const { data, error, loading, reload } = useApi<SetupData>("/api/setup");
  const [note, setNote] = useState<string | null>(null);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!data) return null;
  const missing = (id: string) => data.items.some((i) => i.id === id && !i.done);
  const optional = data.items.filter((i) => !i.required);
  const needs = { company: missing("company"), ai: missing("ai") };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      {!data.requiredDone && <header>
        <h1 className="text-[34px] font-light leading-tight tracking-tight">{needs.company && needs.ai ? "Two things and you can start" : "One thing and you can start"}</h1>
        {needs.ai && <p className="mt-1 text-ink-2">Your key is kept encrypted on the server and never shown again.</p>}
      </header>}
      {note && <Notice tone="warn">{note}</Notice>}
      {data.requiredDone ? <FirstGoal /> : <StartForm needs={needs} onDone={async (n) => { setNote(n); await reload(); window.dispatchEvent(new Event(SETUP_CHANGED)); }} />}
      <details className="group rounded-2xl border border-line bg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 sm:px-5 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
          <span>Add later <span className="font-normal text-ink-3">· optional, {optional.filter((i) => i.done).length} of {optional.length} added</span></span>
          <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <ul className="divide-y divide-line border-t border-line">{optional.map((item) => <Extra key={item.id} item={item} />)}</ul>
      </details>
      {data.requiredDone ? (
        <Link href="/" className="inline-block text-sm text-ink-2 hover:underline">Open the dashboard</Link>
      ) : (
        <Button
          variant="ghost"
          onClick={() => {
            sessionStorage.setItem(SKIP_SETUP_KEY, "1");
            window.location.href = "/";
          }}
        >
          Skip for now
        </Button>
      )}
    </div>
  );
}
