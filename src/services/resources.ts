// The shared resource library used by people and agents.
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb, rawRows, schema } from "@/db";
import { ApiError, notFound } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { ALLOWED_FILE_TYPES, contentMatchesType, extractText, fileExtension } from "@/lib/extract";
import { getStorage } from "@/lib/storage";

export const TRUST_LEVELS = ["verified_company", "external_research", "unverified_assumption", "ai_draft", "approved_brand", "published"] as const;
export const TRUST_LABELS: Record<string, string> = {
  verified_company: "Verified company information",
  external_research: "External research",
  unverified_assumption: "Unverified assumption",
  ai_draft: "AI-generated draft",
  approved_brand: "Approved brand asset",
  published: "Published content",
};

const FTS = sql`to_tsvector('english', ${schema.resources.title} || ' ' || ${schema.resources.description} || ' ' || ${schema.resources.textContent})`;

/** Turns free text into an "any of these words" search so long objectives still match. */
export function toOrQuery(text: string): string {
  const words = [...new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 30);
  return words.join(" | ");
}

type SearchRow = { id: string; title: string; category: string; trustLevel: string; snippet: string; mimeType: string | null; version: number };

export async function searchResources(opts: { query: string; categories?: string[]; limit?: number }): Promise<SearchRow[]> {
  const db = await getDb();
  const tsQuery = toOrQuery(opts.query);
  if (!tsQuery) return [];
  const categoryFilter: SQL = opts.categories ? sql`and category in (${sql.join(opts.categories.map((c) => sql`${c}`), sql`, `)})` : sql``;
  const rows = await rawRows<{ id: string; title: string; category: string; trust_level: string; snippet: string; mime_type: string | null; version: number }>(
    db,
    sql`select id, title, category, trust_level, mime_type, version,
          ts_headline('english', text_content, to_tsquery('english', ${tsQuery}), 'MaxWords=45, MinWords=20, StartSel="", StopSel=""') as snippet
        from resources
        where status = 'active' ${categoryFilter}
          and to_tsvector('english', title || ' ' || description || ' ' || text_content) @@ to_tsquery('english', ${tsQuery})
        order by ts_rank(to_tsvector('english', title || ' ' || description || ' ' || text_content), to_tsquery('english', ${tsQuery})) desc
        limit ${opts.limit ?? 20}`,
  );
  return rows.map((r) => ({ id: r.id, title: r.title, category: r.category, trustLevel: r.trust_level, snippet: r.snippet, mimeType: r.mime_type, version: r.version }));
}

/** Selects a small amount of relevant context instead of sending the whole library to every agent. */
export async function retrieveContext(query: string, categories: string[]) {
  const db = await getDb();
  const pinned = categories.length
    ? await db.select().from(schema.resources).where(and(eq(schema.resources.pinned, true), eq(schema.resources.status, "active"), inArray(schema.resources.category, categories)))
    : [];
  const found = categories.length ? await searchResources({ query, categories, limit: 5 }) : [];
  const blocks = pinned.map((r) => `[${TRUST_LABELS[r.trustLevel]}] ${r.title} (id ${r.id}, v${r.version})\n${r.textContent.slice(0, 2500)}`);
  for (const r of found) {
    if (pinned.some((p) => p.id === r.id)) continue;
    blocks.push(`[${TRUST_LABELS[r.trustLevel]}] ${r.title} (id ${r.id}, v${r.version})\nExcerpt: ${r.snippet}`);
  }
  return { text: blocks.join("\n\n"), ids: [...pinned.map((r) => r.id), ...found.map((r) => r.id)] };
}

export async function readResourceForAgent(id: string, categories: string[]) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("That is not a valid resource id.");
  const db = await getDb();
  const [row] = await db.select().from(schema.resources).where(eq(schema.resources.id, id));
  if (!row || row.status !== "active") throw new Error("Resource not found.");
  // Permissions are enforced here, so an agent cannot read outside its allowed categories.
  if (!categories.includes(row.category)) throw new Error("This agent does not have access to that category.");
  const text =
    row.extractionStatus === "extracted" || row.textContent
      ? row.textContent.slice(0, 15000)
      : `No text is available for this file (${row.mimeType ?? "unknown type"}). Its contents have not been analyzed.`;
  return { id: row.id, title: row.title, trustLevel: TRUST_LABELS[row.trustLevel], version: row.version, text };
}

export function maxUploadBytes() {
  return (Number(process.env.MAX_UPLOAD_MB) || 100) * 1024 * 1024;
}

export function validateUpload(name: string, data: Buffer) {
  const ext = fileExtension(name);
  if (!ALLOWED_FILE_TYPES[ext]) {
    throw new ApiError(400, `"${ext || name}" files are not supported. Use PDF, TXT, MD, DOCX, CSV, PNG, JPG, WEBP, MP4, WEBM, MOV, MP3, WAV or M4A.`, "UNSUPPORTED_FILE");
  }
  if (data.length === 0) throw new ApiError(400, "This file is empty.", "EMPTY_FILE");
  if (data.length > maxUploadBytes()) throw new ApiError(400, `This file is larger than the ${process.env.MAX_UPLOAD_MB || 100} MB limit.`, "FILE_TOO_LARGE");
  if (!contentMatchesType(ext, data)) throw new ApiError(400, `This file's contents do not match its .${ext} extension.`, "FILE_MISMATCH");
  return { ext, mime: ALLOWED_FILE_TYPES[ext].mime };
}

type CreateInput = {
  title: string;
  description?: string;
  category: string;
  trustLevel: string;
  sourceUrl?: string | null;
  campaignId?: string | null;
  workflowId?: string | null;
  createdBy?: string;
};

export async function createFileResource(input: CreateInput & { fileName: string; data: Buffer }) {
  const { ext, mime } = validateUpload(input.fileName, input.data);
  const db = await getDb();
  const storageKey = await getStorage().save(input.data, ext);
  const extraction = await extractText(ext, input.data);
  const [row] = await db
    .insert(schema.resources)
    .values({
      title: input.title,
      description: input.description ?? "",
      category: input.category,
      trustLevel: input.trustLevel,
      mimeType: mime,
      originalName: input.fileName,
      sizeBytes: input.data.length,
      storageKey,
      textContent: extraction.text,
      extractionStatus: extraction.status,
      extractionError: extraction.error,
      sourceUrl: input.sourceUrl,
      campaignId: input.campaignId,
      workflowId: input.workflowId,
      createdBy: input.createdBy ?? "user",
    })
    .returning();
  await snapshot(row, "First version");
  await logActivity({ action: "Added resource", detail: row.title, actor: row.createdBy, workflowId: input.workflowId });
  return row;
}

export async function createTextResource(input: CreateInput & { text: string; pinned?: boolean }) {
  const db = await getDb();
  const [row] = await db
    .insert(schema.resources)
    .values({
      title: input.title,
      description: input.description ?? "",
      category: input.category,
      trustLevel: input.trustLevel,
      mimeType: "text/markdown",
      textContent: input.text,
      extractionStatus: "extracted",
      sourceUrl: input.sourceUrl,
      campaignId: input.campaignId,
      workflowId: input.workflowId,
      createdBy: input.createdBy ?? "user",
      pinned: input.pinned ?? false,
    })
    .returning();
  await snapshot(row, "First version");
  await logActivity({ action: "Added resource", detail: row.title, actor: row.createdBy, workflowId: input.workflowId });
  return row;
}

type ResourceRow = typeof schema.resources.$inferSelect;

async function snapshot(row: ResourceRow, note: string) {
  const db = await getDb();
  await db.insert(schema.resourceVersions).values({
    resourceId: row.id,
    version: row.version,
    title: row.title,
    trustLevel: row.trustLevel,
    mimeType: row.mimeType,
    originalName: row.originalName,
    sizeBytes: row.sizeBytes,
    storageKey: row.storageKey,
    textContent: row.textContent,
    note,
    createdBy: row.createdBy,
  });
}

async function getResourceOrThrow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.resources).where(eq(schema.resources.id, id));
  if (!row) throw notFound("Resource");
  return row;
}

export type ResourcePatch = Partial<{ title: string; description: string; category: string; trustLevel: string; pinned: boolean; status: string; text: string; note: string }>;

export async function updateResource(id: string, patch: ResourcePatch) {
  const db = await getDb();
  const existing = await getResourceOrThrow(id);
  const { text, note, ...fields } = patch;
  const textChanged = text !== undefined && text !== existing.textContent;
  const trustChanged = fields.trustLevel !== undefined && fields.trustLevel !== existing.trustLevel;
  const newVersion = textChanged || trustChanged;
  const [row] = await db
    .update(schema.resources)
    .set({ ...fields, ...(textChanged ? { textContent: text } : {}), version: newVersion ? existing.version + 1 : existing.version, updatedAt: new Date() })
    .where(eq(schema.resources.id, id))
    .returning();
  if (newVersion) await snapshot(row, note || (textChanged ? "Edited text" : "Changed trust level"));
  await logActivity({ action: "Updated resource", detail: row.title, actor: "user" });
  return row;
}

export async function addFileVersion(id: string, fileName: string, data: Buffer, note: string) {
  const db = await getDb();
  const existing = await getResourceOrThrow(id);
  const { ext, mime } = validateUpload(fileName, data);
  const storageKey = await getStorage().save(data, ext);
  const extraction = await extractText(ext, data);
  const [row] = await db
    .update(schema.resources)
    .set({
      mimeType: mime,
      originalName: fileName,
      sizeBytes: data.length,
      storageKey,
      textContent: extraction.text,
      extractionStatus: extraction.status,
      extractionError: extraction.error ?? null,
      version: existing.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(schema.resources.id, id))
    .returning();
  await snapshot(row, note || "Uploaded new version");
  await logActivity({ action: "Uploaded new resource version", detail: `${row.title} v${row.version}`, actor: "user" });
  return row;
}

export async function listResources(opts: { q?: string; category?: string; trustLevel?: string; includeArchived?: boolean }) {
  const db = await getDb();
  const conditions: SQL[] = [];
  if (!opts.includeArchived) conditions.push(eq(schema.resources.status, "active"));
  if (opts.category) conditions.push(eq(schema.resources.category, opts.category));
  if (opts.trustLevel) conditions.push(eq(schema.resources.trustLevel, opts.trustLevel));
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    const tsQuery = toOrQuery(q);
    conditions.push(tsQuery ? sql`(${FTS} @@ to_tsquery('english', ${tsQuery}) or ${schema.resources.title} ilike ${pattern})` : sql`${schema.resources.title} ilike ${pattern}`);
  }
  const rows = await db
    .select({
      id: schema.resources.id,
      title: schema.resources.title,
      description: schema.resources.description,
      category: schema.resources.category,
      trustLevel: schema.resources.trustLevel,
      status: schema.resources.status,
      pinned: schema.resources.pinned,
      mimeType: schema.resources.mimeType,
      originalName: schema.resources.originalName,
      sizeBytes: schema.resources.sizeBytes,
      storageKey: schema.resources.storageKey,
      extractionStatus: schema.resources.extractionStatus,
      createdBy: schema.resources.createdBy,
      version: schema.resources.version,
      updatedAt: schema.resources.updatedAt,
    })
    .from(schema.resources)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(schema.resources.updatedAt))
    .limit(200);
  return rows.map(({ storageKey, ...r }) => ({ ...r, hasFile: Boolean(storageKey) }));
}
