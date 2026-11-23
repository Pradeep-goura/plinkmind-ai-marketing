import { route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { footageRunning, startFootage } from "@/media/auto-footage";

/** Whether footage is being made for this project. */
export const GET = route<{ id: string }>(async (_req, { id }) => ({ running: footageRunning(id) }));

/** Makes footage for every empty scene: AI clips first, then free stock video. Runs in the background. */
export const POST = route<{ id: string }>(async (_req, { id }) => {
  rateLimit("footage", 6, 60000);
  if (!footageRunning(id)) void startFootage(id);
  return { running: true };
});
