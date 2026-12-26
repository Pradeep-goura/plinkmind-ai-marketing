import { NextResponse } from "next/server";
import { renderSVG } from "uqr";
import { z } from "zod";
import { currentSession, setSessionCookie } from "@/accounts/session";
import { confirmTwoFactor, startTwoFactor, stopTwoFactor, twoFactorState } from "@/accounts/two-factor";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";

const me = () => {
  const session = currentSession();
  if (!session) throw new ApiError(401, "Log in to continue.", "UNAUTHORIZED");
  return session;
};

// Answers can hold a secret or recovery codes, so no browser or proxy keeps a copy.
const secret = (body: unknown) => NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });

const password = z.string().min(1, "Enter your password.").max(200);
const code = z.string().trim().min(6, "Enter the 6-digit code.").max(20);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), password }),
  z.object({ action: z.literal("confirm"), code }),
  z.object({ action: z.literal("stop"), password, code }),
]);

export const GET = route(async () => twoFactorState(me().userId));

export const POST = route(async (req) => {
  const { userId, workspace } = me();
  const body = await parseBody(req, input);
  if (body.action === "start") {
    const { secret: key, uri } = await startTwoFactor(userId, body.password);
    return secret({ key, qr: `data:image/svg+xml;base64,${Buffer.from(renderSVG(uri, { border: 2 })).toString("base64")}` });
  }
  if (body.action === "confirm") {
    const { recoveryCodes, tokenVersion } = await confirmTwoFactor(userId, body.code);
    await logActivity({ action: "Two-step login turned on", actor: "user" });
    const res = secret({ recoveryCodes });
    // The other devices are signed out; this one stays logged in.
    setSessionCookie(req, res, { userId, workspaceId: workspace.id, tokenVersion });
    return res;
  }
  await stopTwoFactor(userId, body.password, body.code);
  await logActivity({ level: "warn", action: "Two-step login turned off", actor: "user" });
  return { on: false };
});
