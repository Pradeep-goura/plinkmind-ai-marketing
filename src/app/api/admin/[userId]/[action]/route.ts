import { NextResponse } from "next/server";
import { resetUserPassword, resetUserTwoFactor, setUserWorkspacesStatus } from "@/accounts/admin";
import { notFound, requireAdmin, route } from "@/lib/api";

/**
 * The admin's actions on one user: `reset-password` (returns a temporary password and signs them out everywhere),
 * `reset-2fa` (turns two-step login off for someone who lost their phone), `disable` (turns their workspace off and signs them out) and `enable`. Never on the owner's account.
 */
export const POST = route<{ userId: string; action: string }>(async (_req, { userId, action }) => {
  await requireAdmin();
  // The answer holds a password, so no browser or proxy may keep a copy.
  if (action === "reset-password") return NextResponse.json(await resetUserPassword(userId), { headers: { "Cache-Control": "no-store" } });
  if (action === "reset-2fa") {
    await resetUserTwoFactor(userId);
    return { ok: true };
  }
  if (action === "disable" || action === "enable") {
    await setUserWorkspacesStatus(userId, action === "disable" ? "disabled" : "active");
    return { ok: true, status: action === "disable" ? "disabled" : "active" };
  }
  throw notFound("Action");
});
