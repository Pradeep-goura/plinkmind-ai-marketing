"use client";

// The twelve steps the team follows for one brand, and what it found at each.
import { useState } from "react";
import { Check, Copy, ExternalLink, Loader2 } from "lucide-react";
import { formatDate } from "@/lib/client";
import { Button, Empty, Notice, Panel } from "@/components/ui";

const lines = (items: string[] = [], none = "None found.") => (items.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-sm text-ink-3">{none}</p>);

function CopyText({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button small variant="ghost" onClick={async () => { await navigator.clipboard.writeText(text).catch(() => {}); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {done ? "Copied" : label}
    </Button>
  );
}

/** FAQ data for the website. "<" is escaped so that no answer can end the script tag. */
const faqCode = (faq: { q: string; a: string }[]) =>
  `<script type="application/ld+json">\n${JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) }, null, 2).replace(/</g, "\\u003c")}\n</script>`;

export function FlowTab({ data, analyse, busy, working }: { data: any; analyse: () => void; busy: boolean; working: boolean }) {
  const { project: p, flow, website, tests, rated } = data;
  const r = p.research;
  const m = p.market;
  const seen = m?.visibility?.at(-1);
  const report = m?.reports?.at(-1);
  if (!p.brand) return <Panel><Empty title="Reading the website first">The analysis starts by itself once the website is read.</Empty></Panel>;
  return (
    <div className="space-y-4">
      <Panel title="How the team works on this brand">
        <ol className="grid gap-2 sm:grid-cols-2">
          {flow.map((s: any, i: number) => (
            <li key={s.id} className="flex items-start gap-2.5 rounded-xl border border-line px-3 py-2">
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${s.state === "done" ? "bg-ultra text-white" : "bg-plane-2 text-ink-3"}`}>{s.state === "done" ? <Check size={12} aria-label="Done" /> : s.state === "working" ? <Loader2 size={12} className="animate-spin" aria-label="Working" /> : i + 1}</span>
              <span className="min-w-0"><span className="block text-sm font-semibold">{s.label}</span><span className="block text-[13px] text-ink-3">{s.note}</span></span>
            </li>
          ))}
        </ol>
        <div className="mt-3"><Button disabled={working} busy={busy} onClick={analyse}>{r?.full ? "Analyse everything again" : "Analyse everything"}</Button></div>
        {r?.notes?.length > 0 && <div className="mt-3 space-y-2">{r.notes.map((n: string, i: number) => <Notice key={i}>{n}</Notice>)}</div>}
      </Panel>

      {r?.marketing && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Panel title="What you do well">{lines(r.marketing.doingWell)}</Panel>
          <Panel title="Where you lack">
            {r.marketing.fixFirst && <div className="mb-3"><Notice tone="warn"><strong>Fix first:</strong> {r.marketing.fixFirst}</Notice></div>}
            {r.marketing.lacking.length ? <ul className="space-y-2 text-sm">{r.marketing.lacking.map((l: any, i: number) => <li key={i}><strong>{l.what}</strong>{l.who ? ` (${l.who} has it)` : ""}<span className="block text-ink-2">{l.fix}</span></li>)}</ul> : <p className="text-sm text-ink-3">Nothing clear was found.</p>}
          </Panel>
        </div>
      )}

      {r?.competitors?.length > 0 && (
        <Panel title={`Top competitors (${r.competitors.length})`}>
          <ul className="grid gap-3 md:grid-cols-2">
            {r.competitors.map((c: any, i: number) => (
              <li key={i} className="space-y-2 rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2"><strong>{c.name}</strong>{c.checked && c.url && <a className="inline-flex items-center gap-1 text-ultra" href={c.url} target="_blank" rel="noreferrer">Website <ExternalLink size={12} aria-hidden /></a>}{!c.checked && <span className="rounded-md bg-plane-2 px-1.5 text-xs text-ink-3">Website not read</span>}</div>
                {(c.summary || c.positioning) && <p>{c.summary || c.positioning}</p>}
                {c.strengths?.length > 0 && <div><span className="font-semibold">Good at</span>{lines(c.strengths)}</div>}
                {c.weaknesses?.length > 0 && <div><span className="font-semibold">Weak at</span>{lines(c.weaknesses)}</div>}
                {c.learn && <p><span className="font-semibold">Learn from them:</span> {c.learn}</p>}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {r?.market && (
        <Panel title="Market">
          <div className="space-y-2 text-sm"><p>{r.market.summary}</p>{r.market.buyers && <p><strong>Buyers:</strong> {r.market.buyers}</p>}{r.market.trends.length > 0 && lines(r.market.trends)}</div>
        </Panel>
      )}

      {r?.swot && (
        <Panel title="SWOT">
          <div className="grid gap-4 sm:grid-cols-2">
            {([["Strengths", r.swot.strengths], ["Weaknesses", r.swot.weaknesses], ["Opportunities", r.swot.opportunities], ["Threats", r.swot.threats]] as [string, string[]][]).map(([label, items]) => <div key={label}><h3 className="mb-1 text-sm font-semibold">{label}</h3>{lines(items)}</div>)}
          </div>
        </Panel>
      )}

      {r?.campaigns?.length > 0 && <Panel title="Campaigns that work in this field"><ul className="space-y-2 text-sm">{r.campaigns.map((c: any, i: number) => <li key={i}><strong>{c.who ? `${c.who}: ` : ""}{c.what}</strong><span className="block text-ink-2">{c.why}</span></li>)}</ul></Panel>}

      {website && (
        <Panel title={`Website check: SEO ${website.seo.score}/100`}>
          {website.seo.answers && (
            <ul className="mb-4 grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
              {website.seo.answers.map((c: any) => <li key={c.label}><span className={c.ok ? "text-good" : "text-warn"}>{c.ok ? "OK" : "Fix"}</span> <span className="text-ink-3">{c.area}</span> {c.label}{!c.ok && <span className="block text-ink-2">{c.fix}</span>}</li>)}
            </ul>
          )}
          {website.seo.issues.length > 0 && <><h3 className="mb-1 text-sm font-semibold">SEO fixes</h3><ul className="mb-4 space-y-1.5 text-sm">{website.seo.issues.map((x: any, i: number) => <li key={i}><strong>{x.problem}</strong> {x.fix}</li>)}</ul></>}
          {website.seo.fixes && (
            <div className="space-y-3 border-t border-line pt-3">
              <p className="text-[13px] text-ink-3">New texts, ready to paste into your website. The team cannot change the website itself. Check the facts first.</p>
              {([["Page title", website.seo.fixes.title], ["Description", website.seo.fixes.description], ["Main heading", website.seo.fixes.h1], ["Short answer about you", website.seo.fixes.answer]] as [string, string][]).filter(([, v]) => v).map(([label, v]) => <div key={label} className="flex items-start justify-between gap-2 text-sm"><div><span className="font-semibold">{label}</span><p>{v}</p></div><CopyText text={v} /></div>)}
              {website.seo.fixes.faq.length > 0 && (
                <div className="text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">Questions and answers</span><CopyText text={faqCode(website.seo.fixes.faq)} label="Copy as page code" /></div>
                  <dl className="space-y-1.5">{website.seo.fixes.faq.map((f: any, i: number) => <div key={i}><dt className="font-medium">{f.q}</dt><dd className="text-ink-2">{f.a}</dd></div>)}</dl>
                </div>
              )}
            </div>
          )}
        </Panel>
      )}

      {(r?.position || seen) && (
        <Panel title="Brand position and visibility">
          {r?.position && <p className="mb-3 text-sm">{r.position}</p>}
          {seen ? (
            <>
              <p className="mb-2 text-sm"><strong>{seen.seen} of {seen.asked}</strong> searches by buyers show you in the first 10 results.</p>
              <ul className="space-y-1.5 text-sm">{seen.queries.map((q: any, i: number) => <li key={i}>&quot;{q.query}&quot;: {q.rank ? `you are number ${q.rank}` : "you do not appear"}{q.competitors.length ? `. Also there: ${q.competitors.join(", ")}` : ""}</li>)}</ul>
              <p className="mt-2 text-[13px] text-ink-3">Measured {formatDate(seen.at)} with a search service, so Google may order results differently.</p>
            </>
          ) : <p className="text-sm text-ink-3">Visibility needs a free Tavily or Firecrawl key in Settings.</p>}
        </Panel>
      )}

      {m?.leads && (
        <Panel title={`Possible leads (${m.leads.items.length})`}>
          {m.leads.items.length ? (
            <ul className="divide-y divide-line">{m.leads.items.map((l: any, i: number) => (
              <li key={i} className="space-y-1 py-3 text-sm first:pt-0">
                <div className="flex flex-wrap items-center justify-between gap-2"><span><strong>{l.name}</strong> <a className="inline-flex items-center gap-1 text-ultra" href={l.url} target="_blank" rel="noreferrer">Website <ExternalLink size={12} aria-hidden /></a></span>{l.opener && <CopyText text={l.opener} label="Copy message" />}</div>
                <p>{l.why}</p>{l.opener && <p className="text-ink-2">{l.opener}</p>}
              </li>
            ))}</ul>
          ) : <p className="text-sm text-ink-3">{m.leads.note}</p>}
          {m.leads.items.length > 0 && <p className="mt-2 text-[13px] text-ink-3">Found by web search. Check each one, then send the message yourself. Nothing is sent for you.</p>}
        </Panel>
      )}

      {rated.length > 0 && (
        <Panel title="Virality analysis">
          <ul className="space-y-2 text-sm">{rated.map((x: any) => <li key={x.id}><strong>{x.virality.score}/10 {x.title}</strong><span className="block text-ink-2">{x.virality.why}</span></li>)}</ul>
          <p className="mt-2 text-[13px] text-ink-3">The Reviewer&apos;s judgement before posting, not a promise.</p>
        </Panel>
      )}
      {tests.length > 0 && <Panel title="A/B tests">{lines(tests)}</Panel>}

      {report && (
        <Panel title={`Weekly report, ${formatDate(report.at)}`}>
          <dl className="mb-3 grid gap-2 sm:grid-cols-3">{report.numbers.map((n: any) => <div key={n.label} className="rounded-lg border border-line p-2.5"><dt className="text-[13px] text-ink-3">{n.label}</dt><dd className="font-semibold">{n.value}</dd></div>)}</dl>
          <p className="whitespace-pre-line text-sm">{report.text}</p>
        </Panel>
      )}
    </div>
  );
}
