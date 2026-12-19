// The scheduler keeps at most MAX_OPEN_WORKSPACES databases open, and visits only workspaces that may have work.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeDb, getDb, openWorkspaceIds } from "@/db";
import { setSignupOpen, signUp } from "@/accounts/accounts";
import { dueWork, runScheduledWork } from "@/cmo/scheduler";
import { OWNER, currentWorkspace, runInWorkspace, type Workspace } from "@/workspace/context";

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["MAX_OPEN_WORKSPACES", "PM_WORKSPACE_IDLE_MS"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

// Databases are in memory here; the shared test-workspaces folder is left to the files that use it.
afterAll(async () => {
  await closeDb();
});

async function account(name: string): Promise<Workspace> {
  await setSignupOpen(true);
  const { workspace } = await signUp({ name, email: `${name.toLowerCase()}-${randomUUID()}@example.test`, password: "a long password" });
  return { id: workspace.id, owner: false, name: workspace.name };
}

/** One scheduler pass, waiting for the work it started. */
const settle = async (work: () => Promise<unknown>) => {
  await Promise.all(await runScheduledWork(work));
};

describe("scheduler and the open-database limit", () => {
  const MAX = 3;
  const list: Workspace[] = [];

  it("runs due work in every workspace, yet the open count settles at or below MAX_OPEN_WORKSPACES", async () => {
    process.env.MAX_OPEN_WORKSPACES = String(MAX);
    for (let i = 0; i < MAX + 2; i++) list.push(await account(`Busy${i}`));

    let running = 0;
    let most = 0;
    for (let pass = 1; pass <= 2; pass++) {
      const ran: string[] = [];
      await settle(async () => {
        running++;
        most = Math.max(most, running);
        try {
          const id = currentWorkspace().id;
          ran.push(id);
          // The work uses the workspace's own database, as the real ticks do.
          await getDb();
        } finally {
          running--;
        }
      });
      // Every workspace's due work ran in this pass.
      expect(ran.sort()).toEqual([OWNER.id, ...list.map((w) => w.id)].sort());
      // Never more databases open than the limit once the pass is over, and never more runs at once.
      expect(openWorkspaceIds().length).toBeLessThanOrEqual(MAX);
      expect(most).toBeLessThanOrEqual(MAX);
    }
  }, 120000);

  it("skips a workspace that has no due work until something happens in it, but always visits the owner", async () => {
    process.env.MAX_OPEN_WORKSPACES = String(MAX);
    const [quiet, other] = list;
    const visits = new Map<string, number>();
    const count = (id: string) => visits.get(id) ?? 0;
    // `false` means the workspace has nothing due.
    const work = async () => {
      const id = currentWorkspace().id;
      visits.set(id, count(id) + 1);
      return id === OWNER.id || id === other.id ? undefined : false;
    };

    await settle(work);
    expect(count(quiet.id)).toBe(1);
    await settle(work);
    // Nothing happened in `quiet`, so it was not opened again. The owner and a workspace with work were.
    expect(count(quiet.id)).toBe(1);
    expect(count(other.id)).toBe(2);
    expect(count(OWNER.id)).toBe(2);
    await settle(async () => {
      const id = currentWorkspace().id;
      visits.set(id, count(id) + 1);
      return false;
    });
    expect(count(OWNER.id)).toBe(3);
    expect(count(quiet.id)).toBe(1);

    // A request in `quiet` (it may have started a mission) puts it back on the list.
    await runInWorkspace(quiet, () => getDb());
    await settle(work);
    expect(count(quiet.id)).toBe(2);
    // The owner is visited every pass, even after a pass that found nothing due there.
    expect(count(OWNER.id)).toBe(4);
  }, 120000);

  it("a workspace with no missions and no weekly companies has no due work", async () => {
    const fresh = await account("Fresh");
    expect(await runInWorkspace(fresh, () => dueWork())).toBe(false);
  }, 60000);
});
