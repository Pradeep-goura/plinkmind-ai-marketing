// Wakes the AI CMO every half minute while the server runs. One server only, as the README says.
// Each pass visits, inside each workspace, the active workspaces that may have due work, so its database, keys and
// files are used. A workspace whose last visit found nothing due is skipped until other work (a request, a webhook,
// a background job) ends there; the owner's is always visited. At most MAX_OPEN_WORKSPACES visits run at once, and
// after each one the idle databases beyond that limit are closed.
import { inArray } from "drizzle-orm";
import { activeWorkspaces } from "@/accounts/accounts";
import { closeIdleDatabases, getDb, maxOpenWorkspaces, schema } from "@/db";
import { lastWorkEnded, runInWorkspace, type Workspace } from "@/workspace/context";
import { ACTIVE, recoverCmo, tick } from "./engine";
import { autoBrands, startDueWeeks } from "./weekly/start";
import { dueReports } from "@/market/weekly";
import { sendText } from "./whatsapp";
import { captureError } from "@/lib/errors";
import { isOn } from "@/lib/flags";
import { emptyOldTrash } from "@/services/trash";

const store = globalThis as unknown as {
  __pmCmoTimer?: ReturnType<typeof setInterval>;
  __pmCmoPass?: boolean;
  __pmCmoRunning?: Set<string>;
  __pmCmoIdle?: Map<string, number>;
  __pmCmoWake?: Map<string, number>;
  __pmCmoQueue?: { jobs: (() => Promise<void>)[]; active: number };
};

/**
 * One workspace's due work: start the weeks that are due, then step its missions. Returns false when nothing is
 * left that could become due by itself (no active mission and no company with weekly campaigns), so the scheduler
 * can leave the workspace closed until something happens there. A time means nothing is due before then.
 */
export async function dueWork(): Promise<boolean | number> {
  if (!(await isOn("autopilot"))) return true;
  await startDueWeeks().catch(() => {});
  await tick();
  const report = await dueReports(new Date(), (p, text) => sendText(`📊 *Weekly report: ${p.brand?.name ?? p.name}*\n\n${text}`)).catch(() => null);
  await emptyOldTrash().catch(() => {});
  if ((await autoBrands()).length) return true;
  const db = await getDb();
  const [mission] = await db.select({ id: schema.cmoMissions.id }).from(schema.cmoMissions).where(inArray(schema.cmoMissions.status, ACTIVE)).limit(1);
  return mission ? true : (report ?? false);
}

// Workspaces whose scheduled work is waiting or running. A workspace never has two at once.
const running = (store.__pmCmoRunning ??= new Set<string>());
// Workspaces whose last visit found nothing due, with the time that visit started.
const idleSince = (store.__pmCmoIdle ??= new Map<string, number>());
// Of those, the ones with something due later, and when.
const wakeAt = (store.__pmCmoWake ??= new Map<string, number>());
// Visits wait here so that no more than MAX_OPEN_WORKSPACES run (and hold a database open) at once.
const queue = (store.__pmCmoQueue ??= { jobs: [], active: 0 });

function pump() {
  while (queue.active < maxOpenWorkspaces() && queue.jobs.length) {
    const job = queue.jobs.shift()!;
    queue.active++;
    void job().finally(() => {
      queue.active--;
      pump();
    });
  }
}

/** True when the workspace may have due work: the owner's always, others unless nothing happened since an idle visit. */
function mayHaveWork(ws: Workspace): boolean {
  if (ws.owner) return true;
  const idle = idleSince.get(ws.id);
  return idle === undefined || lastWorkEnded(ws.id) >= idle || Date.now() >= (wakeAt.get(ws.id) ?? Infinity);
}

/**
 * Queues `work` in each active workspace that may have due work, without waiting for it: a slow step in one
 * workspace (a reel waiting for footage can take 15 minutes) never holds up the others beyond the limit on runs at
 * once. Each run holds its workspace until it ends; a workspace whose last run is still waiting or going is skipped
 * until the next pass. Errors are logged per workspace. `work` returning false means nothing is due there.
 * Returns one promise per queued workspace, settled when its run ends, so tests can wait for them.
 */
export async function runScheduledWork(work: () => Promise<unknown> = dueWork): Promise<Promise<void>[]> {
  if (store.__pmCmoPass) return [];
  store.__pmCmoPass = true;
  try {
    let list: Workspace[];
    try {
      list = await activeWorkspaces();
    } catch (err) {
      captureError(err, "cmo:workspaces");
      return [];
    }
    const started: Promise<void>[] = [];
    for (const ws of list) {
      if (running.has(ws.id) || !mayHaveWork(ws)) continue;
      running.add(ws.id);
      started.push(
        new Promise<void>((resolve) => {
          queue.jobs.push(async () => {
            const visited = Date.now();
            try {
              // A scheduler visit does not count as use, so it does not keep the database open.
              const result = await runInWorkspace(ws, work, { scheduler: true });
              wakeAt.delete(ws.id);
              if (typeof result === "number") wakeAt.set(ws.id, result);
              if ((result === false || typeof result === "number") && !ws.owner) idleSince.set(ws.id, visited);
              else idleSince.delete(ws.id);
            } catch (err) {
              idleSince.delete(ws.id);
              captureError(err, "cmo", ws.id);
            } finally {
              running.delete(ws.id);
              closeIdleDatabases();
              resolve();
            }
          });
        }),
      );
    }
    pump();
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
