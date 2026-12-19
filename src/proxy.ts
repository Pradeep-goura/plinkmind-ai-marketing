// Runs before every request: nothing private is reachable without a valid login.
import { NextResponse, type NextRequest } from "next/server";
import { isValidSessionToken, SESSION_COOKIE } from "@/lib/crypto";

const PUBLIC_PATHS = new Set(["/login", "/api/auth/login"]);

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith("/api/");

  // Block cross-site form posts to the API.
  if (isApi && !["GET", "HEAD"].includes(req.method)) {
    const origin = req.headers.get("origin");
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
    if (origin && host && new URL(origin).host !== host) {
      return NextResponse.json({ error: "Cross-site request blocked.", code: "FORBIDDEN" }, { status: 403 });
    }
  }

  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();
  // Canva returns here after a sign-in. The route accepts only the random state that the sign-in started with.
  if (pathname === "/api/canva/callback" && req.method === "GET") return NextResponse.next();
  // Signed single-file links for Instagram, and the WhatsApp webhook, which checks Meta's signature itself.
  if (pathname.startsWith("/api/public/media/") || pathname === "/api/whatsapp/webhook") return NextResponse.next();
  if (isValidSessionToken(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (isApi) return NextResponse.json({ error: "Log in to continue.", code: "UNAUTHORIZED" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|brand/).*)"],
};
