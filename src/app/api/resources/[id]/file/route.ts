import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { notFound, route } from "@/lib/api";
import { getStorage } from "@/lib/storage";

const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm", "video/quicktime", "audio/mpeg", "audio/wav", "audio/mp4", "application/pdf"]);

export const GET = route<{ id: string }>(async (req, { id }) => {
  const db = await getDb();
  const versionId = req.nextUrl.searchParams.get("version");
  const [row] = versionId
    ? await db.select().from(schema.resourceVersions).where(eq(schema.resourceVersions.id, versionId))
    : await db.select().from(schema.resources).where(eq(schema.resources.id, id));
  if (!row?.storageKey) throw notFound("File");
  const data = await getStorage().read(row.storageKey);
  const type = row.mimeType ?? "application/octet-stream";
  const inline = INLINE_TYPES.has(type) && req.nextUrl.searchParams.get("download") !== "1";
  const name = (row.originalName ?? "file").replace(/[^\w.-]+/g, "-");
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": inline ? type : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=300",
    },
  });
});
