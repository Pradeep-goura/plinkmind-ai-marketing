"use client";

// The accounts a brand learns from on Instagram, what was found, and the style guide the agents follow.
import { useState } from "react";
import { ExternalLink, ImagePlus, Plus, RefreshCw, X } from "lucide-react";
import { api, formatDate, formatNumber } from "@/lib/client";
import { Button, Empty, Field, Input, Loading, Notice, Panel, Select, Textarea } from "@/components/ui";

type Run = (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void>;
const MAX_REFERENCES = 10;
const MAX_SHOTS = 6;

export const LAYOUT_LABEL: Record<string, string> = { quiet: "Quiet: small heading, much empty space", statement: "Statement: very large heading", editorial: "Editorial: centred, with a thin line" };
export const FONT_LABEL: Record<string, string> = { clean: "Clean (Inter Tight)", serif: "Elegant serif (Instrument Serif)", tech: "Technical (Space Grotesk)", poster: "Poster (Anton)" };

/** The brand's own account and its references. Used on the brand's page and when a brand is added. */
export function AccountFields({ own, references, onChange }: { own: string; references: string[]; onChange: (own: string, references: string[]) => void }) {
  const set = (i: number, value: string) => onChange(own, references.map((r, j) => (j === i ? value : r)));
  return (
    <div className="space-y-3">
      <Field label="Your Instagram (optional)" hint="A profile link or username."><Input value={own} onChange={(e) => onChange(e.target.value, references)} placeholder="instagram.com/yourbrand" /></Field>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">Accounts to learn from (optional)</legend>
        <div className="space-y-2">
          {references.map((r, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label={`Reference account ${i + 1}`} value={r} onChange={(e) => set(i, e.target.value)} placeholder="instagram.com/nothing" />
              <Button small variant="ghost" aria-label={`Remove reference account ${i + 1}`} onClick={() => onChange(own, references.filter((_, j) => j !== i))}><X size={14} aria-hidden /></Button>
            </div>
          ))}
        </div>
        {references.length < MAX_REFERENCES && <div className="mt-2"><Button small variant="secondary" onClick={() => onChange(own, [...references, ""])}><Plus size={14} aria-hidden /> Add an account</Button></div>}
      </fieldset>
    </div>
  );
}

const lines = (text: string) => text.split("\n").map((l) => l.replace(/^[-•]\s*/, "").trim()).filter(Boolean);
const list = (items: string[]) => (items.length ? <ul className="list-disc pl-5 space-y-0.5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-ink-3">Nothing clear.</p>);

function Shots({ id, handle, shots, busy, disabled, run }: { id: string; handle: string; shots: any[]; busy: string | null; disabled: boolean; run: Run }) {
  const key = `shots-${handle}`;
  const input = `shots-${handle.replace(/\./g, "-")}`;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a className="inline-flex items-center gap-1 font-semibold" href={`https://www.instagram.com/${handle}/`} target="_blank" rel="noreferrer">@{handle} <ExternalLink size={12} aria-hidden /></a>
        {shots.length < MAX_SHOTS && (
          <label htmlFor={input} className={`inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[13px] font-semibold ${disabled || busy === key ? "opacity-50" : "cursor-pointer hover:border-ink-3"}`}>
            <ImagePlus size={14} aria-hidden /> {busy === key ? "Adding" : "Add screenshots"}
            <input id={input} type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only" disabled={disabled || busy === key} aria-label={`Add screenshots of @${handle}`}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = "";
                if (!files.length) return;
                const form = new FormData();
                form.set("handle", handle);
                files.forEach((f) => form.append("files", f));
                void run(key, () => api(`/api/ads/${id}/instagram/shots`, { method: "POST", form }), "Screenshots added");
              }} />
          </label>
        )}
      </div>
      {shots.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {shots.map((s, i) => (
            <div key={s.id} className="relative">
              <img src={`/api/ads/${id}/instagram/shots/${s.id}`} alt={`Screenshot ${i + 1} of @${handle}`} className="h-24 w-[72px] rounded-lg border border-line object-cover" />
              <button type="button" disabled={disabled} aria-label={`Remove screenshot ${i + 1} of @${handle}`} onClick={() => run(`shot-${s.id}`, () => api(`/api/ads/${id}/instagram/shots/${s.id}`, { method: "DELETE" }))} className="absolute -right-1.5 -top-1.5 rounded-full bg-black p-1 text-white"><X size={12} aria-hidden /></button>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

const TEXTS: [key: string, label: string, hint?: string][] = [
  ["summary", "In short"], ["colours", "Colours"], ["typography", "Lettering"], ["composition", "Composition"],
  ["pictures", "Pictures", "Added to every picture prompt."], ["captions", "Captions"],
];
const LISTS: [key: string, label: string][] = [["hooks", "Ways to open"], ["formats", "Formats"], ["reels", "Reels"], ["avoid", "Avoid"]];

function Guide({ id, guide: g, busy, working, run }: { id: string; guide: any; busy: string | null; working: boolean; run: Run }) {
  const [form, setForm] = useState<any>(null);
  const save = (body: unknown, done: string) => run("guide", async () => { await api(`/api/ads/${id}/instagram`, { method: "PATCH", body }); setForm(null); }, done);
  const edit = () => setForm({ ...Object.fromEntries(TEXTS.map(([k]) => [k, g[k]])), ...Object.fromEntries(LISTS.map(([k]) => [k, g[k].join("\n")])), style: g.style });
  return (
    <Panel title="Style guide" action={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={g.on} disabled={busy === "guide"} onChange={(e) => save({ on: e.target.checked }, e.target.checked ? "The agents follow the guide" : "The guide is off")} /> Agents follow this guide</label>}>
      {form ? (
        <div className="space-y-3">
          {TEXTS.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}><Textarea rows={2} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
          {LISTS.map(([k, label]) => <Field key={k} label={label} hint="One on each line."><Textarea rows={4} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Text layout"><Select value={form.style.layout} onChange={(e) => setForm({ ...form, style: { ...form.style, layout: e.target.value } })}>{Object.entries(LAYOUT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="Heading typeface"><Select value={form.style.font} onChange={(e) => setForm({ ...form, style: { ...form.style, font: e.target.value } })}>{Object.entries(FONT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          </div>
          <div className="flex gap-2">
            <Button small busy={busy === "guide"} onClick={() => save({ ...form, ...Object.fromEntries(LISTS.map(([k]) => [k, lines(form[k])])) }, "Style guide saved")}>Save guide</Button>
            <Button small variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className={g.on ? "" : "opacity-60"}>
          <p className="mb-4 text-lg leading-snug">{g.summary}</p>
          <dl className="grid md:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            {TEXTS.slice(1).map(([k, label]) => g[k] && <div key={k}><dt className="font-semibold">{label}</dt><dd>{g[k]}</dd></div>)}
            <div><dt className="font-semibold">Text on pictures</dt><dd>{LAYOUT_LABEL[g.style.layout]}. {FONT_LABEL[g.style.font]}.</dd></div>
            {LISTS.map(([k, label]) => g[k].length > 0 && <div key={k}><dt className="font-semibold">{label}</dt><dd>{list(g[k])}</dd></div>)}
          </dl>
          <div className="mt-4"><Button small variant="secondary" disabled={working} onClick={edit}>Edit guide</Button></div>
        </div>
      )}
    </Panel>
  );
}

function Findings({ study }: { study: any }) {
  return (
    <Panel title={`What was found, ${formatDate(study.at)}`}>
      <ul className="divide-y divide-line">
        {study.accounts.map((a: any) => (
          <li key={a.handle} className="py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <strong>@{a.handle}</strong>
              <span className="text-ink-3">{[a.own ? "your account" : "", a.followers ? `${formatNumber(a.followers)} followers` : "", a.source === "api" ? `${a.postsRead} posts read` : a.source === "screenshots" ? "from your screenshots" : "not seen"].filter(Boolean).join(" · ")}</span>
            </div>
            {a.note && <p className="mt-1 text-ink-3">{a.note}</p>}
            {a.source !== "none" && (
              <details className="mt-2">
                <summary className="cursor-pointer font-semibold">{a.standouts.length ? `${a.standouts.length} standout posts and what they share` : "Look, hooks and formats"}</summary>
                <div className="mt-2 space-y-3">
                  {a.standouts.length > 0 && <p className="flex flex-wrap gap-x-3 gap-y-1">{a.standouts.map((s: any, i: number) => <a key={i} className="text-ultra" href={s.permalink ?? `https://www.instagram.com/${a.handle}/`} target="_blank" rel="noreferrer">{s.kind}, {s.times}× the usual {s.measure}</a>)}</p>}
                  <div><span className="font-semibold">Look</span><p>{a.look}</p></div>
                  <div><span className="font-semibold">Hooks</span>{list(a.hooks)}</div>
                  <div><span className="font-semibold">Formats</span>{list(a.formats)}</div>
                  <div><span className="font-semibold">Why it worked</span>{list(a.whyItWorked)}</div>
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function InstagramTab({ p, id, linkProblem, busy, working, run }: { p: any; id: string; linkProblem: string | null; busy: string | null; working: boolean; run: Run }) {
  const s = p.instagram ?? { own: "", references: [], shots: [], study: null, guide: null };
  const saved = JSON.stringify([s.own, s.references]);
  const [form, setForm] = useState({ own: s.own as string, references: (s.references.length ? s.references : [""]) as string[], from: saved });
  // Saving tidies links into usernames, so the form takes over what was saved.
  if (form.from !== saved) setForm({ own: s.own, references: s.references.length ? s.references : [""], from: saved });
  const changed = JSON.stringify([form.own.trim(), form.references.map((r) => r.trim()).filter(Boolean)]) !== saved;
  const handles: string[] = [s.own, ...s.references].filter(Boolean);
  const canStudy = handles.length > 0 && !changed && (!linkProblem || s.shots.length > 0);
  return (
    <div className="space-y-4">
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Panel title="Accounts">
          <AccountFields own={form.own} references={form.references} onChange={(own, references) => setForm({ ...form, own, references })} />
          <div className="mt-4"><Button small disabled={!changed || working} busy={busy === "accounts"} onClick={() => run("accounts", () => api(`/api/ads/${id}/instagram`, { method: "PUT", body: { own: form.own, references: form.references } }), "Accounts saved")}>Save accounts</Button></div>
        </Panel>
        <Panel title="Study">
          {linkProblem && <div className="mb-3"><Notice>{linkProblem} Until then, add screenshots of posts you like: each account can have {MAX_SHOTS}.</Notice></div>}
          {!handles.length ? <Empty title="No accounts yet">Save an account first.</Empty> : (
            <ul className="divide-y divide-line">{handles.map((h) => <Shots key={h} id={id} handle={h} shots={s.shots.filter((x: any) => x.handle === h)} busy={busy} disabled={working} run={run} />)}</ul>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button disabled={!canStudy || working} busy={busy === "study"} onClick={() => (!s.guide?.edited || confirm("Studying again writes a new guide and replaces your changes. Continue?")) && run("study", () => api(`/api/ads/${id}/instagram`, { method: "POST" }), "Study started")}><RefreshCw size={14} aria-hidden /> {s.study ? "Study again" : "Study now"}</Button>
            {changed && handles.length > 0 && <span className="text-[13px] text-ink-3">Save the accounts first.</span>}
          </div>
          <p className="mt-3 text-[13px] text-ink-3">The agents learn the method, not the material: no logos, pictures or lines are copied. Nobody can promise that a post goes viral.</p>
        </Panel>
      </div>
      {working && p.status === "studying" && <Loading label="Studying the accounts" />}
      {s.guide && <Guide id={id} guide={s.guide} busy={busy} working={working} run={run} />}
      {s.study && <Findings study={s.study} />}
    </div>
  );
}
