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

// Workspaces whose scheduled work is still running. A workspace never has two at once.
const running = ((globalThis as unknown as { __pmCmoRunning?: Set<string> }).__pmCmoRunning ??= new Set<string>());

/**
 * Starts `work` in each active workspace, one after another, without waiting for it: a slow step in one workspace
 * (a reel waiting for footage can take 15 minutes) never holds up the others. Each run holds its workspace until it
 * ends; a workspace whose last run is still going is skipped until the next pass. Errors are logged per workspace.
 * Returns the runs it started, so tests can wait for them.
 */
export async function runScheduledWork(work: () => Promise<unknown> = dueWork): Promise<Promise<void>[]> {
  if (store.__pmCmoPass) return [];
  store.__pmCmoPass = true;
  try {
    let list: Workspace[];
    try {
      list = await activeWorkspaces();
    } catch (err) {
      console.error("[cmo] Could not list the workspaces:", message(err));
      return [];
    }
    const started: Promise<void>[] = [];
    for (const ws of list) {
      if (running.has(ws.id)) continue;
      running.add(ws.id);
      const run = runInWorkspace(ws, work)
        .then(
          () => {},
          (err) => console.error(`[cmo] Workspace ${ws.id}:`, message(err)),
        )
        .finally(() => running.delete(ws.id));
      started.push(run);
    }
    return started;
  } finally {
    store.__pmCmoPass = false;
  }
}

export function startScheduler() {
  if (store.__pmCmoTimer || process.env.CMO_SCHEDULER === "off") return;
  const every = Number(process.env.CMO_TICK_MS) || 30000;
  // Work cut off by the restart is put back in line in every workspace first. A workspace still recovering is
  // skipped by the passes until it is done.
  void runScheduledWork(recoverCmo).catch(() => {});
  store.__pmCmoTimer = setInterval(() => {
    void runScheduledWork().catch(() => {});
  }, every);
}
