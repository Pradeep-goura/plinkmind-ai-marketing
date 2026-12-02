import { ApiError, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { approveAllReady, ROUTINES, runRoutine, type Routine } from "@/growth/engine";

/** Starts a routine now. Scans can take a few minutes, so it runs in the background and shows up in the run log. */
export const POST = route<{ routine: string }>(async (_req, { routine }) => {
  if (routine === "approve-all") {
    const n = await approveAllReady();
    void runRoutine("send", { manual: true }).catch(() => {});
    return { approved: n };
  }
  if (!ROUTINES.includes(routine as Routine)) throw new ApiError(404, "Unknown routine.", "NOT_FOUND");
  rateLimit(`growth-run-${routine}`, 6, 60000);
  void runRoutine(routine as Routine, { manual: true }).catch(() => {});
  return { started: true };
});
