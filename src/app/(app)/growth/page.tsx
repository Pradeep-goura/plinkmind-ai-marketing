"use client";

import { useState } from "react";
import { Building2, Check, Copy, ExternalLink, Flame, Inbox, MailCheck, MapPin, MessageCircle, Plus, Radar, Repeat, ScrollText, Send, Sparkles, UserRound } from "lucide-react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Input, Loading, Notice, Panel, Select, Tabs, Textarea, useToast } from "@/components/ui";

const ROUTINES: { id: string; label: string; what: string; icon: typeof Radar }[] = [
  { id: "social", label: "Social posts", what: "Finds people asking for help on Threads, X, LinkedIn and Facebook", icon: Radar },
  { id: "founders", label: "Founders", what: "Finds startup founders and their company email", icon: UserRound },
  { id: "local", label: "Local businesses", what: "Checks local businesses' websites, place by place", icon: MapPin },
  { id: "brands", label: "Brands", what: "Finds brands with creator and partner programs", icon: Building2 },
  { id: "send", label: "Sending", what: "Sends approved emails within the daily limit", icon: Send },
  { id: "followups", label: "Follow-ups", what: "Follows up in the same thread when nobody answers", icon: Repeat },
  { id: "inbox", label: "Inbox", what: "Reads replies and bounces, drafts answers", icon: Inbox },
  { id: "report", label: "Daily report", what: "The day in one table, sent on WhatsApp", icon: ScrollText },
];

const KIND: Record<string, string> = { social: "Social post", founder: "Founder", local: "Local business", brand: "Brand" };
const STATUS: Record<string, string> = {
  ready: "Needs you", approved: "Queued to send", reply_approved: "Answer queued", sent: "Emailed, waiting", replied: "They replied", conversation: "In conversation",
  failed: "Could not send", no_reply: "No reply", bounced: "Bounced", unsubscribed: "Unsubscribed", skipped: "Skipped", won: "Won", lost: "Lost", done: "Done", no_contact: "No contact details",
};
const LISTS = [
  { id: "todo", label: "To do" },
  { id: "queued", label: "Queued" },
  { id: "active", label: "In progress" },
  { id: "closed", label: "Closed" },
  { id: "runs", label: "Run log" },
  { id: "setup", label: "Setup" },
];

function Pill({ text, tone = "idle" }: { text: string; tone?: "idle" | "good" | "warn" | "bad" | "hot" }) {
  const cls = { idle: "bg-idle-soft text-idle", good: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", hot: "bg-bad-soft text-bad" }[tone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold ${cls}`}>{tone === "hot" && <Flame size={12} aria-hidden />}{text}</span>;
}

const statusTone = (s: string) => (["won", "conversation", "done"].includes(s) ? "good" : ["ready", "replied"].includes(s) ? "warn" : ["failed", "bounced"].includes(s) ? "bad" : "idle");

export default function GrowthPage() {
  const [list, setList] = useState("todo");
  const { data, error, loading, reload } = useApi<any>(`/api/growth?group=${list === "runs" || list === "setup" ? "todo" : list}`, { poll: 8000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();

  async function act(key: string, url: string, body?: object, done?: string, method?: "PATCH" | "PUT") {
    setBusy(key);
    setActionError(null);
    try {
      await api(url, { body: body ?? {}, method });
      await reload();
      if (done) toast(done);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const cfg = data.config;
  const lastRun = (id: string) => data.runs.find((r: any) => r.routine === id);
  const problems = [data.readiness.search, data.readiness.mail, data.readiness.whatsapp].filter(Boolean);

  return (
    <>
      {toastNode}
      <section className="rounded-3xl border border-line bg-surface p-5 sm:p-7 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-[12px] font-semibold uppercase tracking-wider text-ultra">Growth team</p>
            <h1 className="text-2xl sm:text-3xl font-bold mt-1">Leads and Outreach</h1>
            <p className="mt-2 text-ink-2">The team finds people who need you, writes to them in your voice, follows up, reads the replies, and reports every night. You approve what carries your name; everything routine runs by itself.</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Pill text={cfg.enabled ? "Running on schedule" : "Switched off"} tone={cfg.enabled ? "good" : "idle"} />
            <Pill text={cfg.sendMode === "auto" ? "Emails go out by themselves" : "You approve first emails"} tone={cfg.sendMode === "auto" ? "warn" : "idle"} />
            <Button small variant={cfg.enabled ? "ghost" : "primary"} busy={busy === "switch"} onClick={() => act("switch", "/api/growth", { config: { ...cfg, enabled: !cfg.enabled } }, cfg.enabled ? "Switched off" : "Switched on", "PUT")}>{cfg.enabled ? "Switch off" : "Switch on"}</Button>
          </div>
        </div>
        {problems.length > 0 && <div className="mt-4 space-y-2">{problems.map((p: string) => <Notice key={p} tone="warn">{p}</Notice>)}</div>}
        <ul className="mt-5 grid sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          {ROUTINES.map((r) => {
            const run = lastRun(r.id);
            const Icon = r.icon;
            return (
              <li key={r.id} className="rounded-2xl border border-line p-3 flex flex-col gap-1.5">
                <div className="flex items-center gap-2"><Icon size={16} className="text-ultra" aria-hidden /><span className="font-semibold text-sm">{r.label}</span>{run && <span className="ml-auto"><Pill text={run.status === "running" ? "Running" : run.status === "failed" ? "Failed" : formatDate(run.startedAt)} tone={run.status === "failed" ? "bad" : run.status === "running" ? "warn" : "idle"} /></span>}</div>
                <p className="text-[12px] text-ink-3">{run ? (run.status === "failed" ? run.error : run.summary) || r.what : r.what}</p>
                <Button small variant="ghost" className="self-start mt-auto" busy={busy === `run-${r.id}` || run?.status === "running"} onClick={() => act(`run-${r.id}`, `/api/growth/run/${r.id}`, {}, `${r.label}: started. Results appear here in a minute or two.`)}>Run now</Button>
              </li>
            );
          })}
        </ul>
      </section>

      {actionError ? <div className="mb-4"><ErrorBanner error={actionError} /></div> : null}

      <Tabs tabs={LISTS.map((l) => ({ ...l, label: data.groupCount[l.id] ? `${l.label} (${data.groupCount[l.id]})` : l.label }))} value={list} onChange={setList} />
      <div className="mt-4">
        {list === "runs" ? <RunLog runs={data.runs} />
          : list === "setup" ? <Setup data={data} busy={busy} act={act} />
          : <LeadList data={data} list={list} busy={busy} act={act} />}
      </div>
    </>
  );
}

function LeadList({ data, list, busy, act }: { data: any; list: string; busy: string | null; act: (key: string, url: string, body?: object, done?: string, method?: "PATCH" | "PUT") => Promise<void> }) {
  const [kind, setKind] = useState("");
  const [adding, setAdding] = useState(false);
  const leads = data.leads.filter((l: any) => !kind || l.kind === kind);
  const readyEmails = data.leads.filter((l: any) => l.status === "ready" && l.channel === "email" && l.email && l.draft?.trim()).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Show" value={kind} onChange={(e) => setKind(e.target.value)} className="w-auto">
          <option value="">All kinds</option>
          {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        {list === "todo" && readyEmails > 0 && <Button small busy={busy === "all"} onClick={() => confirm(`Approve all ${readyEmails} drafted emails? They go out within today's limit.`) && act("all", "/api/growth/run/approve-all", {}, "Approved. Sending now.")}><MailCheck size={14} aria-hidden /> Approve all {readyEmails === 1 ? "1 email" : `${readyEmails} emails`}</Button>}
        <Button small variant="ghost" className="ml-auto" onClick={() => setAdding(!adding)}><Plus size={14} aria-hidden /> Add a lead</Button>
      </div>
      {adding && <AddLead busy={busy} act={act} onDone={() => setAdding(false)} />}
      {!leads.length ? (
        <Empty title={list === "todo" ? "Nothing needs you right now" : "No leads here yet"}>{list === "todo" ? "New leads, drafts and replies that need your eye appear here. Press Run now on a routine above, or switch the team on." : "Leads move here as the team works them."}</Empty>
      ) : (
        <ul className="grid lg:grid-cols-2 gap-3">{leads.map((l: any) => <LeadCard key={l.id} lead={l} busy={busy} act={act} />)}</ul>
      )}
    </div>
  );
}

function LeadCard({ lead, busy, act }: { lead: any; busy: string | null; act: (key: string, url: string, body?: object, done?: string, method?: "PATCH" | "PUT") => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ subject: lead.subject, draft: lead.draft, shortDraft: lead.shortDraft, email: lead.email ?? "" });
  const [copied, setCopied] = useState(false);
  const [thread, setThread] = useState<any[] | null>(null);
  const title = lead.company || lead.name || (lead.kind === "social" ? `Post on ${lead.source}` : "Lead");
  const a = (action: string, done: string) => act(`${action}-${lead.id}`, `/api/growth/leads/${lead.id}/${action}`, {}, done);
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  async function openThread() {
    if (thread) return setThread(null);
    setThread((await api(`/api/growth/leads/${lead.id}`)).messages);
  }
  return (
    <li className="rounded-2xl border border-line bg-surface p-4 flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        {lead.heat === "hot" && <Pill text="Hot" tone="hot" />}
        <Pill text={KIND[lead.kind] ?? lead.kind} />
        <Pill text={STATUS[lead.status] ?? lead.status} tone={statusTone(lead.status)} />
        <span className="ml-auto text-[12px] text-ink-3">{formatDate(lead.updatedAt)}</span>
      </div>
      <div>
        <p className="font-semibold text-[15px]">{title}</p>
        <p className="text-[12px] text-ink-3">{[lead.name && lead.company ? lead.name : "", lead.role, lead.category, lead.city, lead.email, lead.phone].filter(Boolean).join(" · ")}</p>
      </div>
      {lead.reason && <p className="text-ink-2">{lead.reason}</p>}
      {lead.kind === "social" && lead.postText && <blockquote className="border-l-2 border-line pl-3 text-ink-2 line-clamp-4">{lead.postText}</blockquote>}
      {lead.gaps?.length > 0 && <ul className="list-disc pl-5 text-[13px] text-ink-2">{lead.gaps.slice(0, 4).map((g: any) => <li key={g.key}>{g.text}</li>)}</ul>}
      {lead.error && <p className="text-bad text-[13px]">{lead.error}</p>}
      {lead.notes && <p className="text-[12px] text-ink-3">{lead.notes}</p>}

      {editing ? (
        <div className="space-y-2 rounded-xl bg-plane-2 p-3">
          {lead.kind !== "social" && <Field label="Email address"><Input value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></Field>}
          {lead.kind !== "social" && <Field label="Subject"><Input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></Field>}
          <Field label={lead.kind === "social" ? "Your public reply" : lead.status === "replied" ? "Your answer" : "Email"}><Textarea rows={7} value={draft.draft} onChange={(e) => setDraft({ ...draft, draft: e.target.value })} /></Field>
          {lead.kind !== "social" && <Field label="Short version for WhatsApp or SMS"><Textarea rows={3} value={draft.shortDraft} onChange={(e) => setDraft({ ...draft, shortDraft: e.target.value })} /></Field>}
          <div className="flex gap-2">
            <Button small busy={busy === `save-${lead.id}`} onClick={async () => { await act(`save-${lead.id}`, `/api/growth/leads/${lead.id}`, { ...draft, email: draft.email || null }, "Saved", "PATCH"); setEditing(false); }}>Save</Button>
            <Button small variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : (lead.draft || lead.shortDraft) && !["skipped", "no_contact"].includes(lead.status) ? (
        <div className="rounded-xl bg-plane-2 p-3 space-y-1">
          <p className="text-[12px] font-semibold text-ink-3">{lead.kind === "social" ? "Suggested public reply" : lead.status === "replied" ? "Suggested answer" : lead.channel === "whatsapp" ? "WhatsApp message" : `Email${lead.subject ? `: ${lead.subject}` : ""}`}</p>
          <p className="whitespace-pre-line text-ink-2 line-clamp-[10]">{lead.channel === "whatsapp" && lead.status === "ready" ? lead.shortDraft || lead.draft : lead.draft}</p>
        </div>
      ) : null}

      {thread && (
        <ol className="space-y-2 rounded-xl border border-line p-3">
          {thread.length ? thread.map((m) => <li key={m.id} className={m.direction === "in" ? "pl-0" : "pl-6"}><p className="text-[12px] text-ink-3">{m.direction === "in" ? "Them" : "You"} · {formatDate(m.createdAt)}{m.status === "bounce" ? " · bounced" : ""}</p><p className="whitespace-pre-line text-ink-2 line-clamp-6">{m.body}</p></li>) : <li className="text-ink-3">No emails yet.</li>}
        </ol>
      )}

      <div className="flex flex-wrap gap-1.5 pt-2 mt-auto border-t border-line">
        {lead.kind === "social" && lead.postUrl && <a href={lead.postUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-ultra hover:bg-plane-2"><ExternalLink size={14} aria-hidden /> Open post</a>}
        {lead.kind === "social" && lead.draft && <Button small variant="ghost" onClick={() => copy(lead.draft)}>{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? "Copied" : "Copy reply"}</Button>}
        {lead.waLink && lead.status === "ready" && <a href={lead.waLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-good hover:bg-plane-2"><MessageCircle size={14} aria-hidden /> Open in WhatsApp</a>}
        {lead.status === "ready" && lead.channel === "email" && <Button small busy={busy === `send-${lead.id}`} onClick={() => a("send", "Sent")}><Send size={14} aria-hidden /> Send now</Button>}
        {lead.status === "ready" && lead.channel === "email" && <Button small variant="secondary" busy={busy === `approve-${lead.id}`} onClick={() => a("approve", "Queued to send")}>Approve</Button>}
        {lead.status === "failed" && <Button small busy={busy === `send-${lead.id}`} onClick={() => a("send", "Sent")}>Try again</Button>}
        {lead.status === "replied" && <Button small busy={busy === `reply_ok-${lead.id}`} onClick={() => a("reply_ok", "Answer sent")}><Send size={14} aria-hidden /> Send this answer</Button>}
        {lead.status === "replied" && <Button small variant="ghost" onClick={() => a("reply_mine", "It's yours")}>I'll answer</Button>}
        {lead.status === "ready" && lead.channel !== "email" && <Button small variant="secondary" onClick={() => a("done", "Noted")}><Check size={14} aria-hidden /> {lead.kind === "social" ? "I replied" : "I sent it"}</Button>}
        {["conversation", "sent", "replied"].includes(lead.status) && <Button small variant="ghost" onClick={() => a("won", "Marked as won")}>Won</Button>}
        {["conversation", "sent", "replied"].includes(lead.status) && <Button small variant="ghost" onClick={() => a("lost", "Marked as lost")}>Lost</Button>}
        {["ready", "approved", "failed", "replied"].includes(lead.status) && !editing && <Button small variant="ghost" onClick={() => setEditing(true)}>Edit</Button>}
        {["ready", "approved", "failed", "no_contact"].includes(lead.status) && <Button small variant="ghost" onClick={() => a("skip", "Skipped")}>Skip</Button>}
        {["skipped", "no_contact", "lost", "no_reply"].includes(lead.status) && <Button small variant="ghost" onClick={() => (lead.email || lead.phone ? a("reopen", "Back in To do") : setEditing(true))}>{lead.email || lead.phone ? "Reopen" : "Add an email"}</Button>}
        {lead.kind !== "social" && <Button small variant="ghost" onClick={openThread}>{thread ? "Hide emails" : "Emails"}</Button>}
      </div>
    </li>
  );
}

function AddLead({ busy, act, onDone }: { busy: string | null; act: (key: string, url: string, body?: object, done?: string) => Promise<void>; onDone: () => void }) {
  const [f, setF] = useState({ kind: "brand", name: "", company: "", email: "", website: "", phone: "", notes: "" });
  return (
    <Panel title="Add a lead">
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={async (e) => { e.preventDefault(); await act("add", "/api/growth/leads", f, "Lead added"); onDone(); }}>
        <Field label="Kind"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="brand">Brand to pitch</option><option value="founder">Founder</option><option value="local">Local business</option></Select></Field>
        <Field label="Company"><Input value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></Field>
        <Field label="Person's name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Website"><Input value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="What should the message mention?" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Button type="submit" busy={busy === "add"}>Add and draft</Button></div>
      </form>
    </Panel>
  );
}

function RunLog({ runs }: { runs: any[] }) {
  if (!runs.length) return <Empty title="No runs yet">Each routine run appears here with what it did, or what stopped it.</Empty>;
  return (
    <Panel flush>
      <ul className="divide-y divide-line">
        {runs.map((r) => (
          <li key={r.id} className="p-3.5 text-sm">
            <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{ROUTINES.find((x) => x.id === r.routine)?.label ?? r.routine}</span><Pill text={r.status === "done" ? "Done" : r.status === "failed" ? "Failed" : "Running"} tone={r.status === "failed" ? "bad" : r.status === "done" ? "good" : "warn"} /><span className="ml-auto text-[12px] text-ink-3">{formatDate(r.startedAt)}</span></div>
            <p className={`mt-1 ${r.status === "failed" ? "text-bad" : "text-ink-2"}`}>{r.status === "failed" ? r.error : r.summary}</p>
            {r.report && <details className="mt-1"><summary className="cursor-pointer text-[13px] text-ultra">Show the report</summary><pre className="mt-2 whitespace-pre-wrap text-[12px] text-ink-2">{r.report.replace(/```/g, "")}</pre></details>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const lines = (v: string) => v.split("\n").map((s) => s.trim()).filter(Boolean);

function Setup({ data, busy, act }: { data: any; busy: string | null; act: (key: string, url: string, body?: object, done?: string, method?: "PATCH" | "PUT") => Promise<void> }) {
  const [voice, setVoice] = useState({ ...data.voice });
  const [mail, setMail] = useState({ ...data.mail, password: "" });
  const [cfg, setCfg] = useState({ ...data.config });
  const [text, setText] = useState({ keywords: cfg.social.keywords.join("\n"), founders: cfg.founders.queries.join("\n"), places: cfg.local.places.join("\n"), brands: cfg.brands.queries.join("\n") });
  const set = (path: string, value: unknown) => {
    const [a, b] = path.split(".");
    setCfg(b ? { ...cfg, [a]: { ...cfg[a], [b]: value } } : { ...cfg, [a]: value });
  };
  const toggleIn = (path: string, item: string) => {
    const [a, b] = path.split(".");
    const cur: string[] = cfg[a][b];
    set(path, cur.includes(item) ? cur.filter((x) => x !== item) : [...cur, item]);
  };
  const saveConfig = () => act("cfg", "/api/growth", { config: { ...cfg, social: { ...cfg.social, keywords: lines(text.keywords) }, founders: { ...cfg.founders, queries: lines(text.founders) }, local: { ...cfg.local, places: lines(text.places) }, brands: { ...cfg.brands, queries: lines(text.brands) } } }, "Routines saved", "PUT");
  const num = (v: string) => Number(v) || 0;

  return (
    <div className="grid xl:grid-cols-2 gap-4 items-start">
      <div className="space-y-4">
        <Panel title="1. Your business and your voice">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act("voice", "/api/growth", { voice }, "Voice and rules saved. Every agent uses them from now on.", "PUT"); }}>
            <Notice>Write it like you would brief a new team member. Every agent (the CMO team too) reads this before writing anything.</Notice>
            <Field label="What you sell and who you serve"><Textarea rows={3} value={voice.business} onChange={(e) => setVoice({ ...voice, business: e.target.value })} /></Field>
            <Field label="The offer to put in front of leads"><Textarea rows={2} value={voice.offer} onChange={(e) => setVoice({ ...voice, offer: e.target.value })} /></Field>
            <Field label="Prices" hint="Only these are ever quoted. Leave empty to never mention prices."><Input value={voice.prices} onChange={(e) => setVoice({ ...voice, prices: e.target.value })} /></Field>
            <Field label="How you write" hint="Paste three of your best replies, three emails and one post you are proud of."><Textarea rows={6} value={voice.samples} onChange={(e) => setVoice({ ...voice, samples: e.target.value })} /></Field>
            <Field label="Never say or do"><Input value={voice.neverSay} onChange={(e) => setVoice({ ...voice, neverSay: e.target.value })} /></Field>
            <Field label="Your rules"><Textarea rows={3} value={voice.rules} onChange={(e) => setVoice({ ...voice, rules: e.target.value })} /></Field>
            <Field label="Always hand these to me" hint="Replies about these wait for you, even when sending is automatic."><Input value={voice.askFirst} onChange={(e) => setVoice({ ...voice, askFirst: e.target.value })} /></Field>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Your name"><Input value={voice.senderName} onChange={(e) => setVoice({ ...voice, senderName: e.target.value })} /></Field>
              <Field label="Email footer" hint="Added under every email, exactly as written."><Textarea rows={3} value={voice.emailFooter} onChange={(e) => setVoice({ ...voice, emailFooter: e.target.value })} /></Field>
            </div>
            <Button type="submit" busy={busy === "voice"}>Save voice and rules</Button>
          </form>
        </Panel>
        <Panel title="2. Your mailbox">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act("mail", "/api/growth", { mail: { ...mail, smtpPort: mail.smtpPort === "" ? "" : num(mail.smtpPort), imapPort: mail.imapPort === "" ? "" : num(mail.imapPort), password: mail.password || undefined } }, "Mailbox saved", "PUT"); setMail({ ...mail, password: "" }); }}>
            <Notice>Emails go out from your own mailbox and replies are read from it, so everything stays in your Sent and Inbox folders. For Gmail: turn on 2-step verification, then make an app password (Google Account, Security, App passwords) and paste it here. The servers fill themselves in for Gmail.</Notice>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Email address"><Input type="email" value={mail.user} onChange={(e) => setMail({ ...mail, user: e.target.value })} /></Field>
              <Field label="App password" hint={mail.hasPassword ? "Saved." : "Not set."}><Input type="password" autoComplete="off" value={mail.password} onChange={(e) => setMail({ ...mail, password: e.target.value })} /></Field>
              <Field label="Sender name"><Input value={mail.fromName} onChange={(e) => setMail({ ...mail, fromName: e.target.value })} /></Field>
              <Field label="Send from" hint="Usually the same address."><Input value={mail.fromEmail} onChange={(e) => setMail({ ...mail, fromEmail: e.target.value })} /></Field>
            </div>
            <details className="text-sm"><summary className="cursor-pointer text-ultra font-semibold">Not Gmail? Server settings</summary>
              <div className="grid sm:grid-cols-2 gap-3 mt-2">
                <Field label="SMTP server"><Input value={mail.smtpHost} placeholder="smtp.example.com" onChange={(e) => setMail({ ...mail, smtpHost: e.target.value })} /></Field>
                <Field label="SMTP port"><Input value={mail.smtpPort} placeholder="465" onChange={(e) => setMail({ ...mail, smtpPort: e.target.value })} /></Field>
                <Field label="IMAP server"><Input value={mail.imapHost} placeholder="imap.example.com" onChange={(e) => setMail({ ...mail, imapHost: e.target.value })} /></Field>
                <Field label="IMAP port"><Input value={mail.imapPort} placeholder="993" onChange={(e) => setMail({ ...mail, imapPort: e.target.value })} /></Field>
              </div>
            </details>
            <div className="flex gap-2 flex-wrap">
              <Button type="submit" busy={busy === "mail"}>Save mailbox</Button>
              <Button variant="ghost" busy={busy === "testmail"} onClick={() => act("testmail", "/api/growth/test-mail", {}, "Test email sent to your own inbox")}>Send me a test email</Button>
            </div>
          </form>
        </Panel>
      </div>
      <Panel title="3. Routines and limits">
        <div className="space-y-4 text-sm">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="First emails"><Select value={cfg.sendMode} onChange={(e) => set("sendMode", e.target.value)}><option value="approve">I approve them first (recommended)</option><option value="auto">Send by themselves</option></Select></Field>
            <Field label="Most emails a day" hint="Keep it low at first so your mailbox stays trusted."><Input type="number" min={1} max={200} value={cfg.dailyEmailCap} onChange={(e) => set("dailyEmailCap", num(e.target.value))} /></Field>
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.oncePerDomain} onChange={() => set("oncePerDomain", !cfg.oncePerDomain)} /> Contact each company only once, even if several people there are found</label>
          <Field label="Attach to first emails" hint="Your company profile, from the library. Not attached for local businesses.">
            <Select value={cfg.attachmentId ?? ""} onChange={(e) => set("attachmentId", e.target.value || null)}><option value="">Nothing</option>{data.files.map((f: any) => <option key={f.id} value={f.id}>{f.title}</option>)}</Select>
          </Field>

          <fieldset className="rounded-xl border border-line p-3 space-y-2"><legend className="px-1 font-semibold">Social posts</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.social.enabled} onChange={() => set("social.enabled", !cfg.social.enabled)} /> Scan every <Input className="w-16 inline-block" type="number" min={1} value={cfg.social.everyHours} onChange={(e) => set("social.everyHours", num(e.target.value))} /> hours</label>
            <div className="flex flex-wrap gap-3">{data.platforms.map((p: string) => <label key={p} className="flex items-center gap-1.5"><input type="checkbox" checked={cfg.social.platforms.includes(p)} onChange={() => toggleIn("social.platforms", p)} /> {p === "x" ? "X" : p[0].toUpperCase() + p.slice(1)}</label>)}</div>
            <Field label="What buyers write, one per line"><Textarea rows={4} value={text.keywords} onChange={(e) => setText({ ...text, keywords: e.target.value })} /></Field>
            <p className="text-[12px] text-ink-3">Public posts are found through web search. The team drafts a reply; you post it yourself, because these sites do not allow automatic replies to strangers.</p>
          </fieldset>

          <fieldset className="rounded-xl border border-line p-3 space-y-2"><legend className="px-1 font-semibold">Founders</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.founders.enabled} onChange={() => set("founders.enabled", !cfg.founders.enabled)} /> Every <Input className="w-16 inline-block" type="number" min={1} value={cfg.founders.everyHours} onChange={(e) => set("founders.everyHours", num(e.target.value))} /> hours, up to <Input className="w-16 inline-block" type="number" min={1} max={20} value={cfg.founders.perRun} onChange={(e) => set("founders.perRun", num(e.target.value))} /> new founders</label>
            <Field label="Searches, one per line"><Textarea rows={3} value={text.founders} onChange={(e) => setText({ ...text, founders: e.target.value })} /></Field>
          </fieldset>

          <fieldset className="rounded-xl border border-line p-3 space-y-2"><legend className="px-1 font-semibold">Local businesses</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.local.enabled} onChange={() => set("local.enabled", !cfg.local.enabled)} /> Every <Input className="w-16 inline-block" type="number" min={1} value={cfg.local.everyHours} onChange={(e) => set("local.everyHours", num(e.target.value))} /> hours, up to <Input className="w-16 inline-block" type="number" min={1} max={30} value={cfg.local.perRun} onChange={(e) => set("local.perRun", num(e.target.value))} /> businesses</label>
            <Field label="Places, in order" hint="One per line, as City, State. The first place is covered fully before the next starts."><Textarea rows={3} value={text.places} onChange={(e) => setText({ ...text, places: e.target.value })} /></Field>
            <div className="flex flex-wrap gap-x-3 gap-y-1">{data.categories.map((c: any) => <label key={c.id} className="flex items-center gap-1.5"><input type="checkbox" checked={cfg.local.categories.includes(c.id)} onChange={() => toggleIn("local.categories", c.id)} /> {c.label}</label>)}</div>
            <p className="text-[12px] text-ink-3">Businesses come from OpenStreetMap (free). Each website is checked for real gaps, and the message names them. Without an email, you get a ready WhatsApp message to send from your phone.</p>
          </fieldset>

          <fieldset className="rounded-xl border border-line p-3 space-y-2"><legend className="px-1 font-semibold">Brands and partnerships</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.brands.enabled} onChange={() => set("brands.enabled", !cfg.brands.enabled)} /> Every <Input className="w-16 inline-block" type="number" min={1} value={cfg.brands.everyHours} onChange={(e) => set("brands.everyHours", num(e.target.value))} /> hours</label>
            <Field label="Searches, one per line"><Textarea rows={2} value={text.brands} onChange={(e) => setText({ ...text, brands: e.target.value })} /></Field>
          </fieldset>

          <fieldset className="rounded-xl border border-line p-3 space-y-2"><legend className="px-1 font-semibold">Follow-ups, inbox and report</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.followUps.enabled} onChange={() => set("followUps.enabled", !cfg.followUps.enabled)} /> Follow up after <Input className="w-14 inline-block" type="number" min={1} value={cfg.followUps.afterDays} onChange={(e) => set("followUps.afterDays", num(e.target.value))} /> days, at most <Input className="w-14 inline-block" type="number" min={0} max={3} value={cfg.followUps.max} onChange={(e) => set("followUps.max", num(e.target.value))} /> times</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.inbox.enabled} onChange={() => set("inbox.enabled", !cfg.inbox.enabled)} /> Read the inbox every <Input className="w-16 inline-block" type="number" min={2} value={cfg.inbox.everyMinutes} onChange={(e) => set("inbox.everyMinutes", num(e.target.value))} /> minutes</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.report.enabled} onChange={() => set("report.enabled", !cfg.report.enabled)} /> Daily report on WhatsApp at <Input className="w-20 inline-block" value={cfg.report.time} onChange={(e) => set("report.time", e.target.value)} /> (your time)</label>
          </fieldset>
          <Notice>Every email names you, offers a one-line way to opt out, and is never sent twice to the same person or to anyone who bounced or said no. Start with one routine, check the results for a week, then switch on the next.</Notice>
          <Button busy={busy === "cfg"} onClick={saveConfig}><Sparkles size={14} aria-hidden /> Save routines</Button>
        </div>
      </Panel>
    </div>
  );
}
