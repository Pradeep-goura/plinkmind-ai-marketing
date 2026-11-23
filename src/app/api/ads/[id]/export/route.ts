import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/api";
import { buildExportPack } from "@/ads/export";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const only = req.nextUrl.searchParams.get("ad");
    const pack = await buildExportPack(id, only ? [only] : undefined);
    return new NextResponse(new Uint8Array(pack.buffer), {
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${pack.fileName}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
