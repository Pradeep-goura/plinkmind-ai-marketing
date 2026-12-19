// Serves one library file to the outside world, only with a valid, unexpired signed link.
// The link names its workspace, and the file is looked up in that workspace only.
import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import { getStorage } from "@/lib/storage";
import { readMediaToken } from "@/cmo/media-link";
import { workspaceById } from "@/accounts/accounts";
import { runInWorkspace } from "@/workspace/context";

const notFound = () => new NextResponse("Not found", { status: 404 });

export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const link = readMediaToken(token);
  if (!link) return notFound();
  // A deleted or turned-off workspace's links stop working.
  const workspace = await workspaceById(link.workspaceId);
  if (!workspace) return notFound();
  return runInWorkspace(workspace, async () => {
    const db = await getDb();
    const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, link.resourceId));
    if (!file?.storageKey || !file.mimeType) return notFound();
    let data = await getStorage().read(file.storageKey);
    let type = file.mimeType;
    // Instagram only accepts JPEG pictures.
    if (link.format === "jpg" && type.startsWith("image/")) {
      data = await sharp(data).flatten({ background: "#000000" }).jpeg({ quality: 92 }).toBuffer();
      type = "image/jpeg";
    }
    return new NextResponse(new Uint8Array(data), { headers: { "content-type": type, "content-length": String(data.length), "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
  });
}
