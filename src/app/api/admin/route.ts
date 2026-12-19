import { z } from "zod";
import { getSignupOpen, setSignupOpen } from "@/accounts/accounts";
import { listWorkspacesForAdmin } from "@/accounts/admin";
import { parseBody, requireAdmin, route } from "@/lib/api";

/** Sign-up and every workspace, for the admin. Never a password, token or key. */
export const GET = route(async () => {
  await requireAdmin();
  const [signupOpen, list] = await Promise.all([getSignupOpen(), listWorkspacesForAdmin()]);
  return { signupOpen, workspaces: list };
});

/** Opens or closes sign-up. */
export const PATCH = route(async (req) => {
  await requireAdmin();
  const { signupOpen } = await parseBody(req, z.object({ signupOpen: z.boolean() }));
  await setSignupOpen(signupOpen);
  return { signupOpen: await getSignupOpen() };
});
