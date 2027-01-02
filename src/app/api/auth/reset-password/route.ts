import { z } from "zod";
import { resetPassword } from "@/accounts/reset";
import { parseBody, publicRoute } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";

export const POST = publicRoute(async (req) => {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  rateLimit(`reset:${ip}`, 20, 15 * 60 * 1000);
  const body = await parseBody(req, z.object({ email: z.string().max(254), code: z.string().max(40), password: z.string() }));
  await resetPassword(body.email, body.code, body.password);
  return { ok: true };
});
