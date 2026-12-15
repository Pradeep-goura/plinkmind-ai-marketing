import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/api";
import { buildMissionPack } from "@/cmo/export";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const pack = await buildMissionPack((await ctx.params).id);
    return new NextResponse(new Uint8Array(pack.buffer), {
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${pack.fileName}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
