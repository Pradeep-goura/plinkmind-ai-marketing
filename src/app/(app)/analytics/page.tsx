"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { api, formatDate, formatNumber, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Field, Loading, Notice, PageHeader, Panel, Select, useToast } from "@/components/ui";
import { useCampaignOptions } from "@/components/workflow";

// Validated categorical palette, assigned to channels in a fixed order. A ninth channel folds into "Other".
const SERIES_COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];

function LineChart({ rows, metric }: { rows: { date: string; channel: string; value: number }[]; metric: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const { dates, channels, values, max } = useMemo(() => {
    const totals = new Map<string, number>();
    rows.forEach((r) => totals.set(r.channel, (totals.get(r.channel) ?? 0) + r.value));
    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    const keep = ranked.length > 8 ? ranked.slice(0, 7) : ranked;
    const channels = ranked.length > 8 ? [...[...keep].sort(), "Other"] : [...keep].sort();
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    const values = new Map<string, number>();
    for (const r of rows) {
      const c = keep.includes(r.channel) ? r.channel : "Other";
      const key = `${c}|${r.date}`;
      values.set(key, (values.get(key) ?? 0) + r.value);
    }
    return { dates, channels, values, max: Math.max(1, ...values.values()) };
  }, [rows]);

  const W = 760, H = 280, left = 52, right = 14, top = 12, bottom = 28;
  const x = (i: number) => left + (dates.length < 2 ? (W - left - right) / 2 : (i * (W - left - right)) / (dates.length - 1));
  const y = (v: number) => top + (1 - v / max) * (H - top - bottom);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const labelEvery = Math.max(1, Math.ceil(dates.length / 6));
  const svgRef = useRef<SVGSVGElement>(null);

  function onMove(e: React.PointerEvent) {
    const box = svgRef.current!.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const step = dates.length < 2 ? 1 : (W - left - right) / (dates.length - 1);
    setHover(Math.max(0, Math.min(dates.length - 1, Math.round((px - left) / step))));
  }

  const label = metric.replaceAll("_", " ");
  return (
    <div>
      {channels.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-[13px] text-ink-2" aria-label="Legend">
          {channels.map((c, i) => <li key={c} className="flex items-center gap-1.5"><span className="w-3 h-[3px] rounded-full" style={{ background: SERIES_COLORS[i] }} />{c}</li>)}
        </ul>
      )}
      <div className="relative">
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto touch-none" role="img" aria-label={`${label} per day by channel`} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={W - right} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
              <text x={left - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--ink-3)">{t >= 10000 ? `${Math.round(t / 1000)}k` : Math.round(t).toLocaleString("en-IN")}</text>
            </g>
          ))}
          {dates.map((d, i) => i % labelEvery === 0 && <text key={d} x={x(i)} y={H - 8} textAnchor="middle" fontSize={12} fill="var(--ink-3)">{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}</text>)}
          {channels.map((c, ci) => {
            const pts = dates.map((d, i) => [x(i), y(values.get(`${c}|${d}`) ?? 0)]);
            return <polyline key={c} points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={SERIES_COLORS[ci]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />;
          })}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={top} y2={H - bottom} stroke="var(--ink-3)" strokeWidth={1} />
              {channels.map((c, ci) => <circle key={c} cx={x(hover)} cy={y(values.get(`${c}|${dates[hover]}`) ?? 0)} r={4} fill={SERIES_COLORS[ci]} stroke="#fff" strokeWidth={2} />)}
            </g>
          )}
        </svg>
        {hover !== null && (
          <div className="absolute pointer-events-none bg-surface border border-line rounded-lg shadow-md px-2.5 py-1.5 text-[13px] top-2 z-10" style={{ left: `${(x(hover) / W) * 100}%`, transform: x(hover) > W * 0.6 ? "translateX(calc(-100% - 10px))" : "translateX(10px)" }}>
            <p className="font-semibold mb-0.5">{new Date(`${dates[hover]}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</p>
            {channels.map((c, ci) => <p key={c} className="flex items-center gap-1.5 whitespace-nowrap"><span className="size-2 rounded-full" style={{ background: SERIES_COLORS[ci] }} />{c}: <strong>{formatNumber(values.get(`${c}|${dates[hover]}`) ?? 0)}</strong></p>)}
          </div>
        )}
      </div>
      <button className="text-[13px] font-semibold text-ultra hover:underline mt-1" onClick={() => setShowTable(!showTable)}>{showTable ? "Hide table" : "Show as table"}</button>
      {showTable && (
        <div className="overflow-x-auto mt-2 max-h-72 overflow-y-auto">
          <table className="text-sm w-full">
            <thead><tr className="text-left border-b border-line"><th className="py-1 pr-3 font-semibold">Date</th>{channels.map((c) => <th key={c} className="py-1 pr-3 font-semibold text-right">{c}</th>)}</tr></thead>
            <tbody>{dates.map((d) => <tr key={d} className="border-b border-line/60"><td className="py-1 pr-3 whitespace-nowrap">{d}</td>{channels.map((c) => <td key={c} className="py-1 pr-3 text-right">{formatNumber(values.get(`${c}|${d}`) ?? 0)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  const campaigns = useCampaignOptions();
  const [campaignId, setCampaignId] = useState("");
  const [metric, setMetric] = useState("");
  const [importCampaign, setImportCampaign] = useState("");
  const query = new URLSearchParams({ ...(campaignId && { campaignId }), ...(metric && { metric }) }).toString();
  const { data, error, loading, reload } = useApi<any>(`/api/analytics${query ? `?${query}` : ""}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  async function run(key: string, fn: () => Promise<any>, done?: (r: any) => string) {
    setBusy(key);
    setActionError(null);
    try {
      const r = await fn();
      await reload();
      if (done) toast(done(r));
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  function upload(file: File) {
    const form = new FormData();
    form.set("file", file);
    if (importCampaign) form.set("campaignId", importCampaign);
    run("csv", () => api("/api/analytics", { form }), (r) => `Imported ${r.imported} values${r.skipped ? `, skipped ${r.skipped} rows` : ""}`);
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <>
      <PageHeader title="Marketing Analytics" description="Your real numbers, from reports you import. Nothing here is estimated." />
      <div className="mb-3"><ErrorBanner error={actionError} /></div>
      {loading && !data ? <Loading /> : error && !data ? <ErrorBanner error={error} onRetry={reload} /> : (
        <div className="grid lg:grid-cols-[1.7fr_1fr] gap-4 items-start">
          <div className="space-y-4 min-w-0">
            {data.containsSample && <Notice tone="warn"><strong>This view includes sample data that is not real.</strong> Remove the sample import before you rely on these numbers.</Notice>}
            {data.totals.length === 0 ? (
              <Panel>
                <Empty title="Analytics are not available yet">No live analytics account is connected and no report has been imported. Export a CSV from your platform to see real numbers.</Empty>
              </Panel>
            ) : (
              <>
                <dl className="flex flex-wrap gap-x-8 gap-y-3 bg-surface border border-line rounded-2xl p-4 sm:p-5">
                  {data.totals.map((t: any) => (
                    <div key={t.metric}><dd className="font-display text-[28px] font-bold leading-none">{formatNumber(t.total)}</dd><dt className="text-[13px] text-ink-2 mt-1 capitalize">{t.metric.replaceAll("_", " ")}</dt></div>
                  ))}
                  <p className="text-[13px] text-ink-3 w-full">Totals from {data.totals[0].firstDate} to {data.totals[0].lastDate}</p>
                </dl>
                <Panel
                  title={<span className="inline-block first-letter:uppercase">{data.selected?.replaceAll("_", " ")} per day</span>}
                  action={
                    <div className="flex gap-2 flex-wrap">
                      <Select aria-label="Metric" className="!w-auto !py-1 text-sm" value={data.selected ?? ""} onChange={(e) => setMetric(e.target.value)}>{data.totals.map((t: any) => <option key={t.metric} value={t.metric}>{t.metric.replaceAll("_", " ")}</option>)}</Select>
                      <Select aria-label="Campaign" className="!w-auto !py-1 text-sm max-w-44" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}><option value="">All campaigns</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                    </div>
                  }
                >
                  <LineChart rows={data.series} metric={data.selected} />
                </Panel>
              </>
            )}
          </div>
          <div className="space-y-4 min-w-0">
            <Panel title="Import a report">
              <p className="text-sm text-ink-2 mb-2">Use a CSV with a <strong>date</strong> column, optionally a <strong>channel</strong> column, and number columns such as impressions or clicks.</p>
              <Field label="Link to campaign (optional)">
                <Select value={importCampaign} onChange={(e) => setImportCampaign(e.target.value)}><option value="">No campaign</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
              </Field>
              <input ref={fileRef} data-testid="csv-file" type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
              <Button className="w-full mt-2" busy={busy === "csv"} onClick={() => fileRef.current?.click()}>Choose CSV file</Button>
              {!data?.containsSample && <Button className="w-full mt-2" variant="ghost" busy={busy === "sample"} onClick={() => run("sample", () => api("/api/analytics", { body: { action: "load_sample" } }), () => "Sample data loaded")}>Load sample data to explore</Button>}
            </Panel>
            <Panel title="Imports">
              {!data?.imports?.length ? <p className="text-sm text-ink-2">No imports yet.</p> : (
                <ul className="space-y-2 text-sm">
                  {data.imports.map((i: any) => (
                    <li key={i.id} className="flex justify-between gap-2 items-start">
                      <span className="min-w-0 break-words">{i.filename}{i.isSample && <span className="ml-1 text-xs font-semibold bg-warn-soft text-warn rounded px-1">Sample</span>}<span className="block text-[13px] text-ink-3">{i.rowCount} values, {formatDate(i.createdAt)}</span></span>
                      <Button small variant="ghost" busy={busy === i.id} onClick={() => run(i.id, async () => { const { undo } = await api<{ undo: string }>(`/api/analytics?importId=${i.id}`, { method: "DELETE" }); toast({ text: "Import removed", undo, onUndone: reload }); })}>Remove</Button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Connected accounts">
              <p className="text-sm text-ink-2">Google Analytics, Search Console and social accounts are not connected. <Link href="/integrations" className="text-ultra underline">See integrations</Link></p>
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
