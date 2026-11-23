import { z } from "zod";
import { ApiError, parseBody, route } from "@/lib/api";
import { approvePlan, changePlan, setMissionState, stepMission } from "@/cmo/engine";

export const POST = route<{ id: string; action: string }>(async (req, { id, action }) => {
  if (action === "approve-plan") await approvePlan(id);
  else if (action === "change-plan") await changePlan(id, (await parseBody(req, z.object({ feedback: z.string().trim().min(3, "Say what should change.").max(1000) }))).feedback);
  else if (action === "pause" || action === "resume" || action === "stop") await setMissionState(id, action);
  else throw new ApiError(404, "Unknown action.", "NOT_FOUND");
  void stepMission(id).catch(() => {});
  return { ok: true };
});
