import { finishLogin } from "@/canva/client";
import { logActivity } from "@/lib/activity";
import { runInWorkspace } from "@/workspace/context";
import { publicRoute } from "@/lib/api";

// Canva sends the owner back here. Open without a login, because the owner may be logged in on localhost
// while Canva only knows 127.0.0.1. The random state from the sign-in is what proves the request.
export const GET = publicRoute(async (req) => {
  const q = req.nextUrl.searchParams;
  const { ok, back, workspace } = await finishLogin(q.get("state") ?? "", q.get("code"));
  if (ok && workspace) await runInWorkspace(workspace, () => logActivity({ action: "Canva connected", actor: "user" }));
  return new Response(null, { status: 303, headers: { Location: `${back}/settings?tab=cmo&canva=${ok ? "connected" : "failed"}` } });
});
