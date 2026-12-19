// Wakes the AI CMO every half minute while the server runs. One server only, as the README says.
// Each pass visits every active workspace in turn, inside that workspace, so its database, keys and files are used.
import { activeWorkspaces } from "@/accounts/accounts";
import { runInWorkspace, type Workspace } from "@/workspace/context";
import { recoverCmo, tick } from "./engine";
import { startDueWeeks } from "./weekly/start";

const store = globalThis as unknown as { __pmCmoTimer?: ReturnType<typeof setInterval>; __pmCmoPass?: boolean };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One workspace's due work: start the weeks that are due, then step its missions. */
async function dueWork() {
  await startDueWeeks().catch(() => {});
  await tick();
}

/**
 * Runs `work` in each active workspace, one at a time. A workspace that fails is logged and the others still run.
 * Overlapping passes are skipped.
 */
export async function runScheduledWork(work: () => Promise<unknown> = dueWork) {
  if (store.__pmCmoPass) return;
  store.__pmCmoPass = true;
  try {
    let list: Workspace[];
    try {
      list = await activeWorkspaces();
    } catch (err) {
      console.error("[cmo] Could not list the workspaces:", message(err));
      return;
    }
    for (const ws of list) {
      try {
        await runInWorkspace(ws, work);
      } catch (err) {
        console.error(`[cmo] Workspace ${ws.id}:`, message(err));
      }
    }
  } finally {
    store.__pmCmoPass = false;
  }
}

export function startScheduler() {
  if (store.__pmCmoTimer || process.env.CMO_SCHEDULER === "off") return;
  const every = Number(process.env.CMO_TICK_MS) || 30000;
  // Work cut off by the restart is put back in line in every workspace before the first pass.
  const recovered = runScheduledWork(recoverCmo).catch(() => {});
  store.__pmCmoTimer = setInterval(() => {
    void recovered.then(() => runScheduledWork());
  }, every);
}
