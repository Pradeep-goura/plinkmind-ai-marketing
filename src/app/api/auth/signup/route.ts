import { NextResponse } from "next/server";
import { z } from "zod";
import { getSignupOpen, signUp } from "@/accounts/accounts";
import { setSessionCookie } from "@/accounts/session";
import { ApiError, parseBody, publicRoute } from "@/lib/api";
import { getAuthSecret } from "@/lib/crypto";
import { rateLimit } from "@/lib/rate-limit";

/** Whether new people may sign up now, so the login page can offer it. */
export const GET = publicRoute(async () => ({ open: await getSignupOpen() }));

export const POST = publicRoute(async (req) => {
  if (!getAuthSecret()) {
    throw new ApiError(503, "Login is not set up. Run npm run setup, then restart the app.", "AUTH_NOT_CONFIGURED");
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  rateLimit(`signup:${ip}`, 10, 60 * 60 * 1000);
  const body = await parseBody(
    req,
    z.object({
      name: z.string().max(100, "Use up to 100 characters for your name."),
      email: z.string().max(254, "Enter a valid email address."),
      password: z.string(),
      company: z.string().max(200, "Use up to 200 characters for the company name.").nullish(),
    }),
  );
  const { user, workspace } = await signUp(body);
  const res = NextResponse.json({ ok: true });
  setSessionCookie(req, res, { userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion });
  return res;
});
