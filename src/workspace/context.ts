// Which workspace the running code belongs to. Every request and background job runs inside one,
// and the database, settings and files are chosen from it.
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";

/** `name` is the company name shown when no brand is chosen yet. Optional, so ids alone still name a workspace. */
export type Workspace = { id: string; owner: boolean; name?: string };

/** The owner's workspace: today's data in `data/`. */
export const OWNER: Workspace = { id: "owner", owner: true };

export class NoWorkspaceError extends Error {
  constructor() {
    super("This ran outside a workspace, so it cannot tell whose data to use.");
    this.name = "NoWorkspaceError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isWorkspaceId(id: string): boolean {
  return UUID.test(id);
}

// Kept on globalThis so every copy of this module (Next.js can load one twice) shares one context.
const store = globalThis as unknown as {
  __pmWorkspaceAls?: AsyncLocalStorage<Workspace>;
  __pmWorkspaceBusy?: Map<string, number>;
  __pmWorkspaceDone?: (id: string) => void;
};
const als = (store.__pmWorkspaceAls ??= new AsyncLocalStorage<Workspace>());
const busy = (store.__pmWorkspaceBusy ??= new Map<string, number>());

/** How many `runInWorkspace` calls are running in this workspace now. A busy database is never closed. */
export function workspaceBusyCount(id: string): number {
  return busy.get(id) ?? 0;
}

/** Hook the database registry sets, so a workspace counts as used when its work finishes. */
export function onWorkspaceDone(fn: (id: string) => void) {
  store.__pmWorkspaceDone = fn;
}

function checkWorkspace(ws: Workspace) {
  const ok = ws.owner ? ws.id === OWNER.id : isWorkspaceId(ws.id);
  if (!ok) throw new Error(`Not a workspace id: ${ws.id}`);
}

export async function runInWorkspace<T>(ws: Workspace, fn: () => Promise<T>): Promise<T> {
  checkWorkspace(ws);
  busy.set(ws.id, workspaceBusyCount(ws.id) + 1);
  try {
    return await als.run(ws, fn);
  } finally {
    const left = workspaceBusyCount(ws.id) - 1;
    if (left > 0) busy.set(ws.id, left);
    else busy.delete(ws.id);
    store.__pmWorkspaceDone?.(ws.id);
  }
}

/**
 * Starts work that outlives the request: it runs in the current workspace and keeps that workspace busy until it
 * ends, so its database is never closed under it. Work started with plain `void fn()` keeps the workspace but not
 * the busy count, so every background job goes through here.
 */
export function inBackground<T>(fn: () => Promise<T>): Promise<T> {
  let ws: Workspace;
  try {
    ws = currentWorkspace();
  } catch (err) {
    return Promise.reject(err);
  }
  return runInWorkspace(ws, fn);
}

/** The workspace this code runs in, or null outside one. No fallback. */
export function tryCurrentWorkspace(): Workspace | null {
  return als.getStore() ?? null;
}

/** The workspace this code runs in. Outside one it throws, except in tests (`PM_DEFAULT_WORKSPACE=owner`). */
export function currentWorkspace(): Workspace {
  const ws = als.getStore();
  if (ws) return ws;
  if (process.env.PM_DEFAULT_WORKSPACE === "owner") return OWNER;
  throw new NoWorkspaceError();
}

/** Where a workspace keeps its own files: `data` for the owner, `<WORKSPACES_DIR>/<id>` for others. */
export function workspaceDir(ws: Workspace): string {
  checkWorkspace(ws);
  if (ws.owner) return path.resolve("data");
  return path.resolve(process.env.WORKSPACES_DIR || path.join("data", "workspaces"), ws.id);
}

/**
 * A per-workspace setting from the server environment (.env.local). Only the owner's workspace reads these:
 * every other workspace uses only what it saved itself. Server-wide settings (AUTH_SECRET, DATABASE_URL, ...)
 * are read from process.env directly.
 */
export function ownerEnv(name: string): string | undefined {
  return currentWorkspace().owner ? process.env[name] : undefined;
}
