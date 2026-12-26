import { NextResponse } from "next/server";
import { checkReady } from "@/lib/health";

export const dynamic = "force-dynamic";

/** Readiness: the databases answer and files can be saved. Names of checks only, never the reason or an address. */
export async function GET() {
  const { ready, checks } = await checkReady();
  return NextResponse.json({ status: ready ? "ready" : "not_ready", checks }, { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
