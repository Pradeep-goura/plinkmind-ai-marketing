import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { buildMissionPack } from "@/cmo/export";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const pack = await buildMissionPack(id);
  return new NextResponse(new Uint8Array(pack.buffer), {
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${pack.fileName}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
});
