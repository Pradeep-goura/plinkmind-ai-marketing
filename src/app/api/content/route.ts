import { and, desc, eq, ilike, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { createContent } from "@/services/content";

export const GET = route(async (req) => {
  const p = req.nextUrl.searchParams;
  const conditions: SQL[] = [eq(schema.contentItems.archived, p.get("archived") === "1")];
  if (p.get("type")) conditions.push(eq(schema.contentItems.contentType, p.get("type")!));
  if (p.get("approval")) conditions.push(eq(schema.contentItems.approvalStatus, p.get("approval")!));
  if (p.get("publication")) conditions.push(eq(schema.contentItems.publicationStatus, p.get("publication")!));
  if (p.get("campaignId")) conditions.push(eq(schema.contentItems.campaignId, p.get("campaignId")!));
  if (p.get("q")) conditions.push(ilike(schema.contentItems.title, `%${p.get("q")!.replace(/[%_\\]/g, "\\$&")}%`));
  const db = await getDb();
  const rows = await db.select().from(schema.contentItems).where(and(...conditions)).orderBy(desc(schema.contentItems.updatedAt)).limit(200);
  return rows.map(({ body, generationPrompt, ...r }) => ({ ...r, excerpt: body.slice(0, 180) }));
});

const createSchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(200),
  contentType: z.string().min(1),
  platform: z.string().max(80).default(""),
  audience: z.string().max(500).default(""),
  objective: z.string().max(500).default(""),
  campaignId: z.string().uuid().nullish(),
  body: z.string().max(500000).default(""),
});

export const POST = route(async (req) => createContent(await parseBody(req, createSchema)));
