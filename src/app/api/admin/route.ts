import { z } from "zod";
import { getSignupOpen, setSignupOpen } from "@/accounts/accounts";
import { listWorkspacesForAdmin } from "@/accounts/admin";
import { parseBody, requireAdmin, route } from "@/lib/api";
import { appEnv } from "@/lib/app-env";
import { recentErrors } from "@/lib/errors";
import { FLAGS, listFlags, setFlag, type Flag } from "@/lib/flags";

/** Sign-up and every workspace, for the admin. Never a password, token or key. */
export const GET = route(async () => {
  await requireAdmin();
  const [signupOpen, list, flags, errors] = await Promise.all([getSignupOpen(), listWorkspacesForAdmin(), listFlags(), recentErrors(20)]);
  return { signupOpen, workspaces: list, flags, env: appEnv(), errors: errors.map(({ id, at, where, message }) => ({ id, at, where, message })) };
});

/** Opens or closes sign-up, or turns a server switch on or off. */
export const PATCH = route(async (req) => {
  await requireAdmin();
  const body = await parseBody(req, z.union([z.object({ signupOpen: z.boolean() }), z.object({ flag: z.enum(Object.keys(FLAGS) as [Flag, ...Flag[]]), on: z.boolean() })]));
  if ("flag" in body) {
    await setFlag(body.flag, body.on);
    return { flags: await listFlags() };
  }
  await setSignupOpen(body.signupOpen);
  return { signupOpen: await getSignupOpen() };
});
