import { finishLogin } from "@/canva/client";
import { logActivity } from "@/lib/activity";
import { route } from "@/lib/api";

// Canva sends the owner back here. Open without a login, because the owner may be logged in on localhost
// while Canva only knows 127.0.0.1. The random state from the sign-in is what proves the request.
export const GET = route(async (req) => {
  const q = req.nextUrl.searchParams;
  const { ok, back } = await finishLogin(q.get("state") ?? "", q.get("code"));
  if (ok) await logActivity({ action: "Canva connected", actor: "user" });
  return new Response(null, { status: 303, headers: { Location: `${back}/settings?tab=cmo&canva=${ok ? "connected" : "failed"}` } });
});
