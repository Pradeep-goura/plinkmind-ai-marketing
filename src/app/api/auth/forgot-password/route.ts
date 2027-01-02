import { z } from "zod";
import { requestReset } from "@/accounts/reset";
import { parseBody, publicRoute } from "@/lib/api";
import { mailReady } from "@/lib/mail";
import { rateLimit } from "@/lib/rate-limit";

/** Whether this server can send the email. */
export const GET = publicRoute(async () => ({ ready: mailReady() }));

/** Sends a code. The answer is the same whether or not the address has an account. */
export const POST = publicRoute(async (req) => {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  rateLimit(`forgot:${ip}`, 10, 60 * 60 * 1000);
  const { email } = await parseBody(req, z.object({ email: z.email("Enter a valid email address.").max(254, "Enter a valid email address.") }));
  await requestReset(email);
  return { ok: true };
});
