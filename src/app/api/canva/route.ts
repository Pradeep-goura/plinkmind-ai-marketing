import type { NextRequest } from "next/server";
import { z } from "zod";
import { CANVA_SCOPES, CanvaError, canvaStatus, disconnectCanva, loginProblem, saveCanvaApp, startLogin } from "@/canva/client";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { getAuthSecret } from "@/lib/crypto";
import { rateLimit } from "@/lib/rate-limit";

/** The address the owner is using now, and the one Canva sends them back to. Canva takes 127.0.0.1, not localhost. */
function addresses(req: NextRequest) {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "127.0.0.1:3000";
  const [, name, port] = host.match(/^(\[[^\]]+\]|[^:]+)(:\d+)?$/) ?? ["", host, ""];
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(name);
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() || (local ? "http" : req.nextUrl.protocol.replace(":", ""));
  return { back: `${proto}://${host}`, redirect: local ? `http://127.0.0.1${port ?? ""}/api/canva/callback` : `${proto}://${host}/api/canva/callback` };
}

export const GET = route(async (req) => ({ ...(await canvaStatus()), redirectUrl: addresses(req).redirect, scopes: CANVA_SCOPES, problem: loginProblem() }));

const input = z.union([
  z.object({ clientId: z.string().trim().min(5, "Paste the whole client ID.").max(200), clientSecret: z.string().trim().max(500).optional() }),
  z.object({ connect: z.literal(true) }),
  z.object({ disconnect: z.literal(true) }),
]);

export const POST = route(async (req) => {
  rateLimit("canva", 30, 60000);
  const body = await parseBody(req, input);
  if ("clientId" in body) {
    if (!getAuthSecret()) throw new ApiError(400, "AUTH_SECRET is missing, so keys cannot be stored safely. Run npm run setup.", "NO_ENCRYPTION");
    if (!body.clientSecret && !(await canvaStatus()).hasSecret) throw new ApiError(400, "Paste the client secret too.", "VALIDATION");
    await saveCanvaApp(body.clientId, body.clientSecret || null);
    await logActivity({ action: "Canva app saved", actor: "user" });
    return { ok: true };
  }
  if ("disconnect" in body) {
    await disconnectCanva();
    await logActivity({ action: "Canva disconnected", actor: "user" });
    return { ok: true };
  }
  const { back, redirect } = addresses(req);
  try {
    return { url: await startLogin(redirect, back) };
  } catch (err) {
    if (err instanceof CanvaError) throw new ApiError(400, err.message, "CANVA");
    throw err;
  }
});
