import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { createSessionToken, getAuthSecret, safeEqual, SESSION_COOKIE, SESSION_MAX_AGE } from "@/lib/crypto";
import { checkLimit, countHit } from "@/lib/rate-limit";

export const POST = route(async (req) => {
  const password = process.env.ADMIN_PASSWORD?.trim();
  if (!password || password === "change-me" || !getAuthSecret()) {
    throw new ApiError(503, "Login is not set up. Run npm run setup, then restart the app.", "AUTH_NOT_CONFIGURED");
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  // Only wrong passwords count. Once locked out, even the right password must wait.
  checkLimit(`login:${ip}`, 8, 5 * 60 * 1000);
  const body = await parseBody(req, z.object({ password: z.string().min(1, "Enter your password.") }));
  if (!safeEqual(body.password, password)) {
    countHit(`login:${ip}`);
    throw new ApiError(401, "That password is incorrect.", "BAD_PASSWORD");
  }
  await logActivity({ action: "Logged in", actor: "user" });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return res;
});
