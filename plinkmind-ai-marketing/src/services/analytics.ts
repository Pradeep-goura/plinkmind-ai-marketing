// Marketing metrics. Data comes only from your CSV files, or from sample data that is clearly labeled.
import { and, eq, sql } from "drizzle-orm";
import Papa from "papaparse";
import { getDb, schema } from "@/db";
import { ApiError } from "@/lib/api";
import { logActivity } from "@/lib/activity";

function normalizeDate(raw: string): string | null {
  const v = raw.trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v) ?? /^(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(v);
  let parts: [string, string, string] | null = match ? [match[1], match[2], match[3]] : null;
  if (!parts) {
    // Indian-style day-first dates such as 25-10-2026 or 25/10/2026.
    match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(v);
    if (match) parts = [match[3], match[2], match[1]];
  }
  if (!parts) return null;
  const date = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date ? null : date;
}

export function parseMetricsCsv(text: string) {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
  const fields = parsed.meta.fields ?? [];
  const dateField = fields.find((f) => ["date", "day"].includes(f));
  if (!dateField) throw new ApiError(400, "The CSV needs a column named date.", "CSV_INVALID");
  const channelField = fields.find((f) => ["channel", "platform", "source"].includes(f));
  const metricFields = fields.filter((f) => f !== dateField && f !== channelField);
  if (!metricFields.length) throw new ApiError(400, "The CSV needs at least one number column, such as impressions or clicks.", "CSV_INVALID");

  const rows: { date: string; channel: string; metric: string; value: number }[] = [];
  let skipped = 0;
  for (const record of parsed.data) {
    const date = normalizeDate(record[dateField] ?? "");
    if (!date) {
      skipped++;
      continue;
    }
    const channel = channelField ? record[channelField]?.trim() || "all" : "all";
    let any = false;
    for (const metric of metricFields) {
      const value = Number(String(record[metric] ?? "").replace(/[,%\s]/g, ""));
      if (record[metric]?.trim() && Number.isFinite(value)) {
        rows.push({ date, channel, metric, value });
        any = true;
      }
    }
    if (!any) skipped++;
  }
  if (!rows.length) throw new ApiError(400, "No usable rows were found. Dates must look like 2026-10-25 or 25-10-2026.", "CSV_INVALID");
  return { rows, skipped, metrics: [...new Set(rows.map((r) => r.metric))] };
}

export async function importMetricsCsv(filename: string, text: string, campaignId: string | null, isSample = false) {
  const db = await getDb();
  const { rows, skipped, metrics } = parseMetricsCsv(text);
  const [imp] = await db.insert(schema.metricImports).values({ filename, rowCount: rows.length, isSample }).returning();
  for (let i = 0; i < rows.length; i += 500) {
    await db.insert(schema.metrics).values(rows.slice(i, i + 500).map((r) => ({ ...r, campaignId, importId: imp.id })));
  }
  await logActivity({ action: isSample ? "Loaded sample analytics" : "Imported analytics CSV", detail: `${filename}: ${rows.length} values`, actor: "user" });
  return { importId: imp.id, imported: rows.length, skipped, metrics };
}

export async function loadSampleData() {
  const lines = ["date,channel,impressions,clicks,engagements"];
  const start = Date.UTC(2026, 0, 1);
  for (let d = 0; d < 28; d++) {
    const date = new Date(start + d * 86400000).toISOString().slice(0, 10);
    const wave = Math.sin(d / 3);
    lines.push(`${date},LinkedIn,${Math.round(800 + d * 18 + wave * 120)},${Math.round(30 + d + wave * 8)},${Math.round(60 + d * 2 + wave * 12)}`);
    lines.push(`${date},Instagram,${Math.round(1200 + d * 25 - wave * 180)},${Math.round(20 + d * 0.6 - wave * 5)},${Math.round(90 + d * 3 - wave * 15)}`);
  }
  return importMetricsCsv("Sample data (not real)", lines.join("\n"), null, true);
}

export async function getAnalytics(opts: { campaignId?: string | null; metric?: string | null }) {
  const db = await getDb();
  const campaign = opts.campaignId ? eq(schema.metrics.campaignId, opts.campaignId) : undefined;
  const imports = await db.select().from(schema.metricImports).orderBy(sql`${schema.metricImports.createdAt} desc`);
  const totals = await db
    .select({ metric: schema.metrics.metric, total: sql<number>`sum(${schema.metrics.value})::float8`, firstDate: sql<string>`min(${schema.metrics.date})`, lastDate: sql<string>`max(${schema.metrics.date})` })
    .from(schema.metrics)
    .where(campaign)
    .groupBy(schema.metrics.metric)
    .orderBy(schema.metrics.metric);
  const selected = opts.metric && totals.some((t) => t.metric === opts.metric) ? opts.metric : totals[0]?.metric ?? null;
  const series = selected
    ? await db
        .select({ date: schema.metrics.date, channel: schema.metrics.channel, value: sql<number>`sum(${schema.metrics.value})::float8` })
        .from(schema.metrics)
        .where(and(eq(schema.metrics.metric, selected), campaign))
        .groupBy(schema.metrics.date, schema.metrics.channel)
        .orderBy(schema.metrics.date)
    : [];
  const byChannel = selected
    ? await db
        .select({ channel: schema.metrics.channel, value: sql<number>`sum(${schema.metrics.value})::float8` })
        .from(schema.metrics)
        .where(and(eq(schema.metrics.metric, selected), campaign))
        .groupBy(schema.metrics.channel)
        .orderBy(sql`2 desc`)
    : [];
  return { imports, totals, selected, series, byChannel, containsSample: imports.some((i) => i.isSample) };
}

export async function metricsSummaryForAgent(campaignId?: string | null) {
  const data = await getAnalytics({ campaignId });
  if (!data.totals.length) return null;
  const db = await getDb();
  const rows = await db
    .select({ channel: schema.metrics.channel, metric: schema.metrics.metric, total: sql<number>`sum(${schema.metrics.value})::float8`, days: sql<number>`count(distinct ${schema.metrics.date})::int` })
    .from(schema.metrics)
    .where(campaignId ? eq(schema.metrics.campaignId, campaignId) : undefined)
    .groupBy(schema.metrics.channel, schema.metrics.metric);
  const label = data.containsSample ? "WARNING: this includes sample data that is NOT real. Say so clearly.\n" : "";
  return `${label}Imported metrics, ${data.totals[0].firstDate} to ${data.totals[0].lastDate}:\n${rows.map((r) => `${r.channel} | ${r.metric} | total ${r.total} over ${r.days} days`).join("\n")}`;
}
