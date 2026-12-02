// Wakes the AI CMO and the growth team every half minute while the server runs. One server only, as the README says.
// The two run side by side, so a long lead scan never holds up a post that is due.
import { growthTick } from "@/growth/engine";
import { recoverCmo, tick } from "./engine";

const store = globalThis as unknown as { __pmCmoTimer?: ReturnType<typeof setInterval> };

export function startScheduler() {
  if (store.__pmCmoTimer || process.env.CMO_SCHEDULER === "off") return;
  const every = Number(process.env.CMO_TICK_MS) || 30000;
  void recoverCmo().catch(() => {});
  store.__pmCmoTimer = setInterval(() => {
    void tick().catch((err) => console.error("[cmo]", err instanceof Error ? err.message : err));
    void growthTick().catch((err) => console.error("[growth]", err instanceof Error ? err.message : err));
  }, every);
}
