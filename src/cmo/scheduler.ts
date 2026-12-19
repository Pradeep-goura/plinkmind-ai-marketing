// Wakes the AI CMO every half minute while the server runs. One server only, as the README says.
import { recoverCmo, tick } from "./engine";
import { startDueWeeks } from "./weekly/start";

const store = globalThis as unknown as { __pmCmoTimer?: ReturnType<typeof setInterval> };

export function startScheduler() {
  if (store.__pmCmoTimer || process.env.CMO_SCHEDULER === "off") return;
  const every = Number(process.env.CMO_TICK_MS) || 30000;
  void recoverCmo().catch(() => {});
  store.__pmCmoTimer = setInterval(() => {
    void startDueWeeks().catch(() => {}).then(() => tick()).catch((err) => console.error("[cmo]", err instanceof Error ? err.message : err));
  }, every);
}
