import { route } from "@/lib/api";
import { requiredDone, setupChecklist } from "@/workspace/setup";
import { currentWorkspace } from "@/workspace/context";

/** What this workspace has set up. Only done or not and where to set it up: never a key. */
export const GET = route(async () => {
  const items = await setupChecklist();
  return { items, requiredDone: requiredDone(items), owner: currentWorkspace().owner };
});
