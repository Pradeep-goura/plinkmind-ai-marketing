"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatDate, useApi } from "@/lib/client";
import { Button, Empty, ErrorBanner, Loading, PageHeader, Panel, Select, StatusBadge, Tabs } from "@/components/ui";

const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const typeLabel = (t: string) => t.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function CalendarPage() {
  const [cursor, setCursor] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const [view, setView] = useState("month");
  const [type, setType] = useState("");
  const month = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`;
  const { data, error, loading, reload } = useApi<any>(`/api/calendar?month=${month}`);
  const move = (by: number) => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + by, 1));

  const types = [...new Set((data?.dated ?? []).map((i: any) => String(i.contentType)))].sort() as string[];
  const dated = (data?.dated ?? []).filter((i: any) => !type || i.contentType === type);
  const byDay = new Map<string, any[]>();
  for (const item of dated) {
    const when = item.publishedAt ?? item.scheduledFor;
    const key = dayKey(new Date(when));
    byDay.set(key, [...(byDay.get(key) ?? []), item]);
  }
  const start = new Date(cursor);
  start.setDate(1 - ((cursor.getDay() + 6) % 7));
  const cells = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const today = dayKey(new Date());
  const inMonth = dated
    .filter((i: any) => dayKey(new Date(i.publishedAt ?? i.scheduledFor)).startsWith(month))
    .sort((a: any, b: any) => +new Date(a.publishedAt ?? a.scheduledFor) - +new Date(b.publishedAt ?? b.scheduledFor));

  return (
    <>
      <PageHeader title="Content Calendar" description="Everything planned and posted. The AI CMO posts its own work on its date. Drafts you scheduled yourself are reminders." />
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <Button variant="secondary" small aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft size={16} /></Button>
        <h2 className="text-xl font-bold min-w-44 text-center">{cursor.toLocaleString("en-IN", { month: "long", year: "numeric" })}</h2>
        <Button variant="secondary" small aria-label="Next month" onClick={() => move(1)}><ChevronRight size={16} /></Button>
        <Button variant="ghost" small onClick={() => { const n = new Date(); setCursor(new Date(n.getFullYear(), n.getMonth(), 1)); }}>Today</Button>
        {(types.length > 1 || type) && <Select aria-label="Type" className="w-auto" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{[...new Set([...types, ...(type ? [type] : [])])].map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}</Select>}
      </div>
      <Tabs value={view} onChange={setView} tabs={[{ id: "month", label: "Calendar" }, { id: "list", label: "List" }]} />
      {loading && !data ? <Loading /> : error && !data ? <ErrorBanner error={error} onRetry={reload} /> : (
        <div className="grid lg:grid-cols-[1fr_270px] gap-4 items-start">
          <div className="min-w-0">
            {view === "month" ? (
              <div className="bg-surface border border-line rounded-2xl overflow-x-auto">
                <div className="min-w-[640px]">
                  <div className="grid grid-cols-7 border-b border-line">
                    {WEEKDAYS.map((d) => <div key={d} className="px-2 py-1.5 text-[13px] font-semibold text-ink-2">{d}</div>)}
                  </div>
                  <div className="grid grid-cols-7">
                    {cells.map((d, i) => {
                      const key = dayKey(d);
                      const items = byDay.get(key) ?? [];
                      const other = d.getMonth() !== cursor.getMonth();
                      return (
                        <div key={key} className={`min-h-[92px] p-1.5 border-line ${i % 7 ? "border-l" : ""} ${i >= 7 ? "border-t" : ""} ${other ? "bg-plane/60" : ""}`}>
                          <p className={`text-[13px] mb-1 ${key === today ? "bg-ultra text-white rounded-md w-6 h-6 grid place-items-center font-semibold" : other ? "text-ink-3" : "text-ink-2"}`}>{d.getDate()}</p>
                          <ul className="space-y-1">
                            {items.map((item) => (
                              <li key={item.id}>
                                <Link href={item.href ?? `/content/${item.id}`} title={`${typeLabel(item.contentType)}: ${item.title}`} className={`block rounded px-1.5 py-0.5 text-xs font-medium truncate ${item.publicationStatus === "published" ? "bg-good-soft text-good" : "bg-ultra-soft text-ultra-dark"}`}>{item.picture && <img src={item.picture} alt="" loading="lazy" className="mb-0.5 h-10 w-full rounded object-cover" />}{item.href ? `${typeLabel(item.contentType)}: ` : ""}{item.title}</Link>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <Panel flush>
                {inMonth.length === 0 ? <Empty title="Nothing this month">Approve a draft, then schedule it from its page.</Empty> : (
                  <ul className="divide-y divide-line">
                    {inMonth.map((c: any) => (
                      <li key={c.id}>
                        <Link href={c.href ?? `/content/${c.id}`} className="flex justify-between gap-3 px-4 py-3 hover:bg-plane text-sm">
                          <span className="flex min-w-0 items-center gap-3">{c.picture && <img src={c.picture} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}<span className="min-w-0"><span className="block font-medium truncate">{c.title}</span><span className="text-[13px] text-ink-3">{formatDate(c.publishedAt ?? c.scheduledFor)}{`, ${typeLabel(c.contentType)}`}{c.platform ? `, ${c.platform}` : ""}{c.brand ? `, ${c.brand}` : ""}{c.face ? `, face: ${c.face}` : ""}</span></span></span>
                          <StatusBadge status={c.publicationStatus} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            )}
          </div>
          <Panel title="Ready to schedule" flush>
            {data.unscheduled.length === 0 ? <p className="px-5 pb-4 text-sm text-ink-2">Approved content without a date appears here.</p> : (
              <ul className="divide-y divide-line border-t border-line">
                {data.unscheduled.map((c: any) => <li key={c.id}><Link href={`/content/${c.id}`} className="block px-4 py-2.5 text-sm hover:bg-plane truncate">{c.title}</Link></li>)}
              </ul>
            )}
          </Panel>
        </div>
      )}
    </>
  );
}
