import { resetUserPassword, setUserWorkspacesStatus } from "@/accounts/admin";
import { notFound, requireAdmin, route } from "@/lib/api";

/**
 * The admin's actions on one user: `reset-password` (returns a temporary password and signs them out everywhere),
 * `disable` (turns their workspace off and signs them out) and `enable`. Never on the owner's account.
 */
export const POST = route<{ userId: string; action: string }>(async (_req, { userId, action }) => {
  await requireAdmin();
  if (action === "reset-password") return resetUserPassword(userId);
  if (action === "disable" || action === "enable") {
    await setUserWorkspacesStatus(userId, action === "disable" ? "disabled" : "active");
    return { ok: true, status: action === "disable" ? "disabled" : "active" };
  }
  throw notFound("Action");
});
