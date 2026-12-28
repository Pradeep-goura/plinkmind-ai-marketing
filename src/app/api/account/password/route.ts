import { NextResponse } from "next/server";
import { z } from "zod";
import { changePassword } from "@/accounts/profile";
import { currentSession, setSessionCookie } from "@/accounts/session";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";

const input = z.object({
  password: z.string().min(1, "Enter your current password.").max(200),
  // Its length is checked with the other password rules, in one place.
  newPassword: z.string().min(1, "Enter a new password.").max(1000),
});

/** Changes the logged-in person's password. This browser stays logged in; every other one is signed out. */
export const POST = route(async (req) => {
  const session = currentSession();
  if (!session) throw new ApiError(401, "Log in to continue.", "UNAUTHORIZED");
  const { password, newPassword } = await parseBody(req, input);
  const tokenVersion = await changePassword(session.userId, password, newPassword);
  await logActivity({ level: "warn", action: "Password changed", actor: "user" });
  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  setSessionCookie(req, res, { userId: session.userId, workspaceId: session.workspace.id, tokenVersion });
  return res;
});
