import { ApiError, route } from "@/lib/api";
import { leadAction, type LeadAction } from "@/growth/engine";

const ACTIONS: LeadAction[] = ["approve", "send", "skip", "done", "won", "lost", "reply_ok", "reply_mine", "reopen"];

export const POST = route<{ id: string; action: string }>(async (_req, { id, action }) => {
  if (!ACTIONS.includes(action as LeadAction)) throw new ApiError(404, "Unknown action.", "NOT_FOUND");
  return leadAction(id, action as LeadAction);
});
