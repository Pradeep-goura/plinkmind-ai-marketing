import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureOwnerAccount, logInAccount, ownerAccountExists } from "@/accounts/accounts";
import { setSessionCookie } from "@/accounts/session";
import { ApiError, parseBody, publicRoute } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { getAuthSecret } from "@/lib/crypto";
import { checkLimit, countHit } from "@/lib/rate-limit";
import { OWNER, runInWorkspace } from "@/workspace/context";

export const POST = publicRoute(async (req) => {
  if (!getAuthSecret()) {
    throw new ApiError(503, "Login is not set up. Run npm run setup, then restart the app.", "AUTH_NOT_CONFIGURED");
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  // Only wrong passwords count. Once locked out, even the right password must wait.
  checkLimit(`login:${ip}`, 8, 5 * 60 * 1000);
  const body = await parseBody(
    req,
    z.object({ email: z.string().trim().min(1, "Enter your email."), password: z.string().min(1, "Enter your password."), code: z.string().max(40).optional() }),
  );
  await ensureOwnerAccount();
  let result: Awaited<ReturnType<typeof logInAccount>>;
  try {
    result = await logInAccount(body.email, body.password, body.code);
  } catch (err) {
    if (err instanceof ApiError && err.code === "BAD_CODE") countHit(`login:${ip}`);
    if (err instanceof ApiError && err.code === "BAD_LOGIN") {
      countHit(`login:${ip}`);
      // Before accounts, the owner logged in with a password only. Say what is missing instead of "incorrect".
      if (!(await ownerAccountExists())) {
        throw new ApiError(503, "Login is not set up. Add ADMIN_EMAIL to .env.local (npm run setup does it), then restart the app.", "AUTH_NOT_CONFIGURED");
      }
    }
    throw err;
  }
  const { user, workspace } = result;
  const ws = workspace.isOwner ? OWNER : { id: workspace.id, owner: false, name: workspace.name };
  await runInWorkspace(ws, () => logActivity({ action: "Logged in", actor: "user" }));
  const res = NextResponse.json({ ok: true });
  setSessionCookie(req, res, { userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion });
  return res;
});
