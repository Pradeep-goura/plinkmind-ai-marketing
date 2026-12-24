"use client";

import Link from "next/link";
import { use, useState } from "react";
import { ArrowLeft, Check, Copy, X } from "lucide-react";
import { api, formatDate, useApi } from "@/lib/client";
import { Idea, WeekBadge } from "@/components/cmo-week";
import { PostDesign } from "@/components/post-design";
import { Button, ErrorBanner, Field, Input, Loading, Notice, Panel, Textarea, useToast } from "@/components/ui";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const FORMAT: Record<string, string> = { reel: "Reel", image: "Picture post", story: "Story", carousel: "Carousel", article: "Article" };
const POST_STATUS: Record<string, string> = { planned: "Planned", drafting: "Being made", awaiting_approval: "Ready for your check", scheduled: "Approved", in_buffer: "In Buffer", published: "Posted", sent_manual: "Sent to you", skipped: "Skipped", failed: "Failed" };
const DECISION: Record<string, string> = { approve: "You approved the plan", reject: "You rejected the plan", override: "You changed the idea", feedback: "You asked for changes" };
const CHANNEL: Record<string, string> = { instagram: "Instagram", linkedin: "LinkedIn", devto: "dev.to", blog: "Blog" };
const MOVING = ["planning", "replanning", "producing"];

export default function WeekPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, loading, reload } = useApi<any>(`/api/cmo/weekly/${id}`, { poll: (d) => (MOVING.includes(d?.mission?.status) ? 3000 : 15000) });
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [feedback, setFeedback] = useState("");
  const { toast, toastNode } = useToast();

  async function act(key: string, body: object, done: string | ((r: any) => string), path = `/api/cmo/weekly/${id}/${key}`) {
    setBusy(key);
    setActionError(null);
    try {
      const result = await api<any>(path, { body });
      await reload();
      setFeedback("");
      toast(typeof done === "string" ? done : done(result));
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const { campaign, mission, company, posts, idea, otherIdeas, decisions } = data;
  const plan = mission.plan;
  const waiting = mission.status === "awaiting_plan";
  const ready = posts.filter((p: any) => p.status === "awaiting_approval");
  const toCheck = ready.length;
  const blocked = ready.filter((p: any) => p.review?.issues.some((i: any) => i.level === "block")).length;
  const warned = ready.filter((p: any) => p.review?.issues.length).length - blocked;
  const unmade = posts.filter((p: any) => p.status === "failed" && !p.resourceId).length;
  const planning = ["planning", "replanning"].includes(mission.status);
  const firstDay = new Date(`${campaign.weekStart}T00:00:00`);

  return (
    <>
      {toastNode}
      <Link href="/cmo?tab=week" className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 mb-3"><ArrowLeft size={14} aria-hidden /> This week</Link>
      <header className="mb-5 max-w-3xl">
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3"><span>{company.name}, {campaign.weekId}</span><WeekBadge status={campaign.status} missionStatus={mission.status} /></div>
        <h1 className="mt-2 text-[32px] sm:text-[42px] font-light tracking-tight leading-tight">{idea?.title ?? "Planning the week"}</h1>
        {plan && !planning && <p className="mt-2 text-ink-2 text-[17px]">{plan.summary}</p>}
      </header>
      <div className="space-y-5">
        <ErrorBanner error={actionError} />
        {mission.error && (
          <div className="space-y-2">
            {mission.status === "failed" ? <ErrorBanner error={mission.error} /> : <Notice tone="warn">{mission.error}</Notice>}
            {["failed", "paused"].includes(mission.status) && <Button small busy={busy === "resume"} onClick={() => act("resume", {}, "Trying again", `/api/cmo/${mission.id}/resume`)}>Resume</Button>}
          </div>
        )}
        {mission.status === "done" && unmade > 0 && (
          <div className="space-y-2">
            <Notice tone="warn">{unmade} of {posts.length} posts could not be made. The reason is on each post.</Notice>
            <Button small busy={busy === "resume"} onClick={() => act("resume", {}, "Making them again", `/api/cmo/${mission.id}/resume`)}>Make the failed posts again</Button>
          </div>
        )}
        {planning && <Panel><Loading label={mission.log.at(-1)?.text ?? "Planning"} /></Panel>}

        {waiting && (
          <section aria-label="Approval" className="rounded-2xl border border-warn/50 bg-warn-soft p-4 sm:p-5">
            <p className="font-semibold text-[17px]">Approve this week&apos;s plan?</p>
            <p className="text-sm text-ink-2 mt-1">Approving also agrees to the offer{idea?.offer ? <>: <strong className="text-ink">{idea.offer}</strong></> : ""}. The team then makes the posts, and each one waits for your check before it goes out.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button busy={busy === "approve"} onClick={() => act("approve", {}, "Approved. The team is making the posts.")}><Check size={15} aria-hidden /> Approve the plan</Button>
              <Button variant="secondary" busy={busy === "reject"} onClick={() => confirm("Reject this plan? The week becomes free for a new one, and this idea is not suggested again.") && act("reject", { reason: feedback }, "Plan rejected")}><X size={15} aria-hidden /> Reject</Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 items-end">
              <Textarea aria-label="What to change" rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="What should change? For example: more LinkedIn, no discount" className="flex-1 min-w-[220px]" />
              <Button variant="secondary" disabled={feedback.trim().length < 3} busy={busy === "change"} onClick={() => act("change", { feedback }, "Reworking the plan")}>Change the plan</Button>
            </div>
          </section>
        )}
        {toCheck > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/50 bg-warn-soft p-4">
            <p className="text-sm"><strong>{toCheck} post{toCheck === 1 ? " is" : "s are"} ready for your check.</strong> {blocked > 0 && `${blocked} cannot go out until something is fixed. `}{warned > 0 && `${warned} ha${warned === 1 ? "s" : "ve"} a note to read. `}{data.usesBuffer ? "Approved posts go into Buffer's schedule within a few minutes." : company.own ? "Approved posts follow your publishing setting." : "Approved posts come to you to upload, never to your own company's accounts."}</p>
            <Button small busy={busy === "approve-posts"} onClick={() => confirm(`Approve ${toCheck - blocked} posts? Please read the notes on them first.`) && act("approve-posts", {}, (r) => `${r.approved} approved${r.blocked?.length ? `, ${r.blocked.length} need fixing` : ""}`)} disabled={toCheck === blocked}>Approve all {toCheck - blocked}</Button>
          </div>
        )}

        {plan && !planning && (
          <Panel title="The 7 days">
            <div className="grid sm:grid-cols-2 xl:grid-cols-7 gap-3">
              {DAYS.map((name, day) => {
                const list = plan.posts.filter((p: any) => p.day === day).sort((a: any, b: any) => a.time.localeCompare(b.time));
                const date = new Date(firstDay.getTime());
                date.setDate(date.getDate() + day);
                return (
                  <div key={name} className={`rounded-xl border border-line p-3 min-w-0 ${list.length ? "" : "hidden xl:block opacity-50"}`}>
                    <p className="text-[13px] font-semibold">{name}</p>
                    <p className="text-[12px] text-ink-3">{date.toLocaleDateString([], { day: "numeric", month: "short" })}</p>
                    {list.map((p: any) => <p key={p.ref} className="mt-2 text-[13px] leading-snug"><a href={`#${p.ref}`} className="hover:underline"><span className="text-ink-3">{p.time} {FORMAT[p.format]}</span><br />{p.title}</a></p>)}
                  </div>
                );
              })}
            </div>
          </Panel>
        )}

        <div className="grid xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-5 items-start">
          {plan && !planning && (
            <div className="space-y-4 min-w-0">
              {plan.posts.map((p: any) => <PostPlan key={p.ref} p={p} post={posts.find((x: any) => x.ref === p.ref)} busy={busy} act={act} canva={data.canva} changed={async (text) => { await reload(); if (text) toast(text); }} />)}
            </div>
          )}
          <div className="space-y-5 min-w-0">
            {idea && <Panel title="Why this idea"><Idea idea={idea} /></Panel>}
            {waiting && otherIdeas.length > 0 && (
              <Panel title="Or choose another idea">
                <ul className="space-y-5">{otherIdeas.map((o: any) => <li key={o.id}><Idea idea={o} action={<Button small variant="secondary" busy={busy === "use-idea"} onClick={() => act("use-idea", { opportunityId: o.id }, "Planning around this idea")}>Use this instead</Button>} /></li>)}</ul>
              </Panel>
            )}
            {plan && !planning && (
              <Panel title="How we measure it">
                <p className="text-sm text-ink-2">{plan.objective}</p>
                <ul className="mt-2 list-disc pl-5 text-sm space-y-1">{plan.kpis.map((k: string, i: number) => <li key={i}>{k}</li>)}</ul>
                {plan.ads?.length > 0 && <p className="mt-3 text-sm text-ink-2">The plan also has {plan.ads.length} ad{plan.ads.length === 1 ? "" : "s"}. They never go live or cost money unless you confirm a budget.</p>}
                <Link href="/cmo" className="mt-3 inline-block text-sm underline">Full strategy and team chat, under Goals</Link>
              </Panel>
            )}
            {decisions.length > 0 && <Panel title="Your decisions"><ul className="space-y-2 text-sm">{decisions.map((d: any) => <li key={d.id}>{DECISION[d.kind]}<span className="text-ink-3">, {formatDate(d.createdAt)}</span>{d.note && <span className="block text-ink-2">{d.note}</span>}</li>)}</ul></Panel>}
          </div>
        </div>
      </div>
    </>
  );
}

function PostPlan({ p, post, busy, act, canva, changed }: { p: any; post: any; canva: boolean; changed: (text: string) => Promise<void>; busy: string | null; act: (key: string, body: object, done: string | ((r: any) => string), path?: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState("");
  const links = Object.entries((post?.trackedLinks ?? {}) as Record<string, string>);
  const slides: string[] = post?.format === "carousel" && post.resourceId ? [post.resourceId, ...(post.extraResourceIds ?? [])] : [];
  const firstComment = post?.review?.routes.some((r: any) => r.channel === "instagram" && r.via !== "you") && post.format !== "story" && post.trackedLinks?.instagram ? [p.cta, post.trackedLinks.instagram].filter(Boolean).join(" ") : "";
  const file = post?.resourceId ? `/api/resources/${post.resourceId}/file` : null;
  const row = (label: string, value?: string) => value && <div><dt className="text-ink-3 text-[13px]">{label}</dt><dd>{value}</dd></div>;
  return (
    <article id={p.ref} className="rounded-2xl border border-line bg-surface p-4 sm:p-5 scroll-mt-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><p className="text-[13px] text-ink-3">{DAYS[p.day]} {p.time}, {FORMAT[p.format]}, {p.channels.map((c: string) => CHANNEL[c] ?? c).join(" and ")}</p><h3 className="text-[18px] font-semibold tracking-tight">{p.title}</h3></div>
        {post && post.status !== "planned" && <span className="rounded-full bg-plane-2 px-2 py-0.5 text-[12px] font-semibold">{POST_STATUS[post.status] ?? post.status}</span>}
      </div>
      <div className={`mt-3 grid gap-4 ${file ? "sm:grid-cols-[180px_minmax(0,1fr)]" : ""}`}>
        {file && (p.format === "reel" ? <video src={file} controls muted playsInline className="w-full rounded-lg bg-black" /> : slides.length > 1 ? <div className="grid grid-cols-3 sm:grid-cols-2 gap-1.5 content-start">{slides.map((id, i) => <a key={id} href={`/api/resources/${id}/file`} target="_blank" rel="noreferrer"><img src={`/api/resources/${id}/file`} alt={`${p.title}, slide ${i + 1}`} className="w-full rounded-md" /></a>)}</div> : <img src={file} alt={p.title} className="w-full rounded-lg" />)}
        <dl className="space-y-2.5 text-sm min-w-0">
          {row("Hook", p.hook)}
          {row("Angle", p.angle)}
          {row("What it shows", p.brief)}
          {row("Call to action", p.cta)}
          {post?.review ? !editing && <Checks post={post} /> : post?.caption && <div><dt className="text-ink-3 text-[13px]">Caption</dt><dd className="whitespace-pre-line line-clamp-6">{post.caption}</dd></div>}
          {editing && post && <EditPost post={post} close={() => setEditing(false)} act={act} busy={busy} />}
          {links.length > 0 && (
            <div><dt className="text-ink-3 text-[13px]">Tracked link</dt><dd className="flex flex-wrap gap-1.5 mt-1">
              {links.map(([channel, url]) => <Button key={channel} small variant="secondary" title={url} onClick={async () => { await navigator.clipboard.writeText(url).catch(() => {}); setCopied(channel); setTimeout(() => setCopied(""), 1500); }}>{copied === channel ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} {copied === channel ? "Copied" : (CHANNEL[channel] ?? channel)}</Button>)}
            </dd></div>
          )}
          {firstComment && <div><dt className="text-ink-3 text-[13px]">First comment for Instagram, to paste after it is out</dt><dd className="mt-1"><Button small variant="secondary" title={firstComment} onClick={async () => { await navigator.clipboard.writeText(firstComment).catch(() => {}); setCopied("comment"); setTimeout(() => setCopied(""), 1500); }}>{copied === "comment" ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} {copied === "comment" ? "Copied" : "Copy comment"}</Button></dd></div>}
          {file && p.format !== "reel" && ["awaiting_approval", "scheduled"].includes(post.status) && !editing && <PostDesign post={post} canva={canva} done={changed} />}
          {post?.error && <p className="text-bad text-[13px]">{post.error}</p>}
          {post?.status === "awaiting_approval" && !editing && <div className="flex flex-wrap gap-2 pt-1"><Button small disabled={post.review?.issues.some((i: any) => i.level === "block")} busy={busy === `ok-${post.id}`} onClick={() => act(`ok-${post.id}`, {}, "Approved", `/api/cmo/posts/${post.id}/approve`)}><Check size={14} aria-hidden /> Approve</Button><Button small variant="secondary" onClick={() => setEditing(true)}>Edit</Button><Button small variant="ghost" onClick={() => act(`skip-${post.id}`, {}, "Skipped", `/api/cmo/posts/${post.id}/skip`)}>Skip</Button></div>}
          {post && ["scheduled", "in_buffer"].includes(post.status) && <Button small variant="secondary" busy={busy === `back-${post.id}`} onClick={() => act(`back-${post.id}`, {}, "Taken back. It waits for your approval again.", `/api/cmo/posts/${post.id}/take-back`)}>Take it back</Button>}
        </dl>
      </div>
    </article>
  );
}

const VIA: Record<string, (name?: string) => string> = {
  buffer: (name) => `through Buffer, on ${name}`,
  reminder: (name) => `Buffer reminds you to post it on ${name}`,
  auto: () => "posted by this app",
  you: () => "sent to you to upload",
};
const IN_BUFFER: Record<string, string> = { sending: "Sending to Buffer", scheduled: "In Buffer's schedule", waiting: "Waiting for Buffer", unknown: "Checking with Buffer", sent: "Posted", failed: "Not posted" };

/** What goes out, where and when, and what the app found wrong with it. */
function Checks({ post }: { post: any }) {
  const { routes, issues, aiLabel } = post.review;
  return (
    <div className="space-y-3">
      {post.scheduledAt && <div><dt className="text-ink-3 text-[13px]">Goes out</dt><dd>{new Date(post.scheduledAt).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</dd></div>}
      {routes.map((r: any) => {
        const b = post.bufferPosts?.[r.channel];
        return (
          <div key={r.channel}>
            <dt className="text-ink-3 text-[13px]">{CHANNEL[r.channel] ?? r.channel}, {VIA[r.via](r.name)}</dt>
            {b && <dd className={`text-[13px] font-semibold ${b.status === "failed" ? "text-bad" : "text-ink-2"}`}>{IN_BUFFER[b.status]}{b.error ? `: ${b.error}` : ""}</dd>}
            {r.text && <dd tabIndex={0} className="max-h-56 overflow-y-auto whitespace-pre-line break-words">{r.text}</dd>}
          </div>
        );
      })}
      {aiLabel && <p className="text-[13px] text-ink-3">Instagram&apos;s AI label will be on, because it uses AI-made media.</p>}
      {issues.length > 0 && <ul className="space-y-1.5" aria-label="Checks">{issues.map((i: any) => <li key={i.text} className={`rounded-lg px-3 py-2 text-[13px] ${i.level === "block" ? "bg-bad-soft text-bad" : "bg-warn-soft text-warn"}`}>{i.level === "block" ? "Must be fixed: " : "Check: "}{i.text}</li>)}</ul>}
    </div>
  );
}

const localTime = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

function EditPost({ post, close, act, busy }: { post: any; close: () => void; busy: string | null; act: (key: string, body: object, done: string, path?: string) => Promise<void> }) {
  const [caption, setCaption] = useState(post.caption);
  const [linkedinText, setLinkedinText] = useState(post.linkedinText);
  const [hashtags, setHashtags] = useState(post.hashtags.join(" "));
  const [time, setTime] = useState(post.scheduledAt ? localTime(post.scheduledAt) : "");
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      setSaving(true);
      setError(null);
      try {
        const moved = time && time !== (post.scheduledAt ? localTime(post.scheduledAt) : "");
        await api(`/api/cmo/posts/${post.id}`, { method: "PATCH", body: { caption, linkedinText, hashtags: hashtags.split(/[\s,]+/).filter(Boolean), ...(moved ? { scheduledAt: new Date(time).toISOString() } : {}) } });
        location.hash = post.ref;
        location.reload();
      } catch (err) {
        setError(err);
        setSaving(false);
      }
    }}>
      {error != null && <ErrorBanner error={error} />}
      {post.channels.includes("instagram") && <Field label="Instagram caption"><Textarea rows={5} value={caption} onChange={(e) => setCaption(e.target.value)} /></Field>}
      {post.channels.includes("linkedin") && <Field label="LinkedIn text" hint="The tracked link is added below it."><Textarea rows={6} value={linkedinText} onChange={(e) => setLinkedinText(e.target.value)} /></Field>}
      <Field label="Hashtags" hint="Only the first 5 are posted. Instagram allows no more."><Input value={hashtags} onChange={(e) => setHashtags(e.target.value)} /></Field>
      <Field label="Goes out"><Input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      <div className="flex gap-2"><Button type="submit" small busy={saving}>Save</Button><Button type="button" small variant="ghost" onClick={close}>Cancel</Button></div>
    </form>
  );
}
