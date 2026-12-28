import { z } from "zod";
import { updateProfile } from "@/accounts/profile";
import { currentSession } from "@/accounts/session";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";

const input = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(100),
  workspaceName: z.string().trim().min(1, "Enter a workspace name.").max(200).optional(),
});

/** Changes the logged-in person's name, and the name of their own workspace. */
export const PUT = route(async (req) => {
  const session = currentSession();
  if (!session) throw new ApiError(401, "Log in to continue.", "UNAUTHORIZED");
  await updateProfile(session.userId, session.workspace.id, await parseBody(req, input));
  await logActivity({ action: "Profile updated", actor: "user" });
});
