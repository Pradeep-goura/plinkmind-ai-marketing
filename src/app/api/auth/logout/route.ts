import { NextResponse } from "next/server";
import { publicRoute } from "@/lib/api";
import { SESSION_COOKIE } from "@/lib/crypto";

// Open without a valid login, so an old or broken cookie can always be cleared.
export const POST = publicRoute(async () => {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
});
