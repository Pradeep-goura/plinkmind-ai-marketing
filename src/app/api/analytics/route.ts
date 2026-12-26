import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { moveToTrash } from "@/services/trash";
import { getAnalytics, importMetricsCsv, loadSampleData } from "@/services/analytics";

export const GET = route(async (req) => {
  const p = req.nextUrl.searchParams;
  return getAnalytics({ campaignId: p.get("campaignId"), metric: p.get("metric") });
});

export const POST = route(async (req) => {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "Choose a CSV file.", "VALIDATION");
    if (file.size > 10 * 1024 * 1024) throw new ApiError(400, "CSV files can be up to 10 MB.", "FILE_TOO_LARGE");
    const campaignId = String(form.get("campaignId") ?? "") || null;
    return importMetricsCsv(file.name, await file.text(), campaignId);
  }
  const { action } = await parseBody(req, z.object({ action: z.literal("load_sample") }));
  if (action === "load_sample") return loadSampleData();
});

export const DELETE = route(async (req) => {
  const id = req.nextUrl.searchParams.get("importId");
  if (!id) throw new ApiError(400, "Choose an import to remove.", "VALIDATION");
  const db = await getDb();
  const [found] = await db.select({ filename: schema.metricImports.filename }).from(schema.metricImports).where(eq(schema.metricImports.id, id));
  if (!found) throw new ApiError(404, "Import not found.", "NOT_FOUND");
  return { ok: true, undo: await moveToTrash({ table: "metric_imports", id, kind: "Results import", label: found.filename }) };
});
