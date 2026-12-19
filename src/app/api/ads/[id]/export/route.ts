import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { buildExportPack } from "@/ads/export";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const only = req.nextUrl.searchParams.get("ad");
  const pack = await buildExportPack(id, only ? [only] : undefined);
  return new NextResponse(new Uint8Array(pack.buffer), {
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${pack.fileName}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
});
