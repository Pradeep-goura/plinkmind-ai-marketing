import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Liveness: the server answers. Open to everyone, so it says nothing else. */
export const GET = () => NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
