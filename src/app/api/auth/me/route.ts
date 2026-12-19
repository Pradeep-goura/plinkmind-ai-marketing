import { accountSummary } from "@/accounts/accounts";
import { currentSession } from "@/accounts/session";
import { ApiError, route } from "@/lib/api";

/** Who is logged in, for the menu: name, email, admin or not, and the workspace. */
export const GET = route(async () => {
  const session = currentSession();
  const summary = session ? await accountSummary(session.userId, session.workspace.id) : null;
  if (!summary) throw new ApiError(401, "Log in to continue.", "UNAUTHORIZED");
  return summary;
});
