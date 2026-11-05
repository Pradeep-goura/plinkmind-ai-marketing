import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { RESOURCE_CATEGORIES } from "@/ai/agent-definitions";
import { getDb, schema } from "@/db";
import { ApiError, notFound, parseBody, route } from "@/lib/api";
import { addFileVersion, TRUST_LEVELS, updateResource } from "@/services/resources";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [row] = await db.select().from(schema.resources).where(eq(schema.resources.id, id));
  if (!row) throw notFound("Resource");
  const versions = await db
    .select({ id: schema.resourceVersions.id, version: schema.resourceVersions.version, note: schema.resourceVersions.note, trustLevel: schema.resourceVersions.trustLevel, createdBy: schema.resourceVersions.createdBy, createdAt: schema.resourceVersions.createdAt, hasFile: schema.resourceVersions.storageKey })
    .from(schema.resourceVersions)
    .where(eq(schema.resourceVersions.resourceId, id))
    .orderBy(desc(schema.resourceVersions.version));
  const { storageKey, ...safe } = row;
  return { ...safe, hasFile: Boolean(storageKey), versions: versions.map((v) => ({ ...v, hasFile: Boolean(v.hasFile) })) };
});

const patchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(1000).optional(),
  category: z.enum(RESOURCE_CATEGORIES).optional(),
  trustLevel: z.enum(TRUST_LEVELS).optional(),
  pinned: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
  text: z.string().max(500000).optional(),
  note: z.string().max(300).optional(),
});

export const PATCH = route<{ id: string }>(async (req, { id }) => updateResource(id, await parseBody(req, patchSchema)));

/** Uploads a new version of the file. Earlier versions are kept. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "Choose a file to upload.", "VALIDATION");
  return addFileVersion(id, file.name, Buffer.from(await file.arrayBuffer()), String(form.get("note") ?? ""));
});
