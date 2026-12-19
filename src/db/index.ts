// Opens each workspace's database once, applies migrations and adds the starting data.
// Empty DATABASE_URL = built-in local Postgres (PGlite). postgres:// = Supabase or any Postgres server.
// The owner's database is today's one: `PGLITE_DIR || data/pg`, or DATABASE_URL itself.
// Every other workspace has its own: `<WORKSPACES_DIR>/<id>/pg`, or database `ws_<id>` on the same server.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { currentWorkspace, isSchedulerRun, isWorkspaceId, onWorkspaceDone, workspaceBusyCount, workspaceDir, type Workspace } from "@/workspace/context";
import { lockDatabase } from "./lock";
import { closeMainDb } from "./main";
import * as schema from "./schema";
import { seedDatabase, recoverInterruptedWork } from "./seed";

export type Db = PgliteDatabase<typeof schema>;

type Opened = { db: Db; close: () => Promise<void> };
type Entry = { ws: Workspace; opened: Promise<Opened>; lastUsed: number };

// Kept on globalThis so a reloaded module in development reuses the open databases.
const store = globalThis as unknown as { __pmDbs?: Map<string, Entry>; __pmDbClosing?: Map<string, Promise<void>>; __pmDbRecovered?: Set<string> };
const entries = (store.__pmDbs ??= new Map<string, Entry>());
const closing = (store.__pmDbClosing ??= new Map<string, Promise<void>>());
/** Workspaces whose interrupted work was already marked since the server started. */
const recovered = (store.__pmDbRecovered ??= new Set<string>());

// The scheduler's own visits do not count as use: otherwise visiting every workspace each half minute would keep
// all of them open, past MAX_OPEN_WORKSPACES.
onWorkspaceDone((id, scheduler) => {
  const entry = entries.get(id);
  if (entry && !scheduler) entry.lastUsed = Date.now();
});

/** The Postgres database name for a workspace: `ws_` and the uuid's 32 hex digits. */
export function workspaceDbName(id: string): string {
  if (!isWorkspaceId(id)) throw new Error(`Not a workspace id: ${id}`);
  return `ws_${id.replace(/-/g, "").toLowerCase()}`;
}

/** Creates the workspace's database on the owner's Postgres server if it is missing, and returns its address. */
async function workspacePostgresUrl(ownerUrl: string, id: string): Promise<string> {
  const name = workspaceDbName(id);
  const { default: postgres } = await import("postgres");
  const admin = postgres(ownerUrl, { prepare: false, max: 1, onnotice: () => {} });
  try {
    const found = await admin`select 1 from pg_database where datname = ${name}`;
    if (found.length === 0) {
      // The name is checked above (ws_ and 32 hex digits), so it is safe inside the statement.
      await admin.unsafe(`CREATE DATABASE "${name}"`).catch((err: { code?: string }) => {
        if (err.code !== "42P04") throw err; // Created by another request a moment ago.
      });
    }
  } finally {
    await admin.end();
  }
  const url = new URL(ownerUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

/** The PGlite folder (or memory://) for a workspace. */
function pgliteDir(ws: Workspace, ownerUrl: string): string {
  // Tests keep the owner in memory, and then every workspace has its own database in memory too.
  if (ownerUrl.startsWith("memory://")) return "memory://";
  let dir: string;
  if (ws.owner) {
    if (ownerUrl) return ownerUrl;
    dir = process.env.PGLITE_DIR || path.join(process.cwd(), "data", "pg");
  } else {
    dir = path.join(workspaceDir(ws), "pg");
  }
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function open(ws: Workspace): Promise<Opened> {
  const ownerUrl = process.env.DATABASE_URL?.trim() || "";
  const migrationsFolder = path.join(process.cwd(), "drizzle");

  let opened: Opened;
  if (ownerUrl.startsWith("postgres")) {
    const url = ws.owner ? ownerUrl : await workspacePostgresUrl(ownerUrl, ws.id);
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    // prepare:false is required by Supabase's connection pooler.
    const client = postgres(url, { prepare: false, max: ws.owner ? 5 : 2, onnotice: () => {} });
    const pgDb = drizzle(client, { schema });
    try {
      await migrate(pgDb, { migrationsFolder });
    } catch (err) {
      await client.end().catch(() => {});
      throw err;
    }
    opened = { db: pgDb as unknown as Db, close: async () => client.end() };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const dataDir = pgliteDir(ws, ownerUrl);
    // A database in memory belongs to this process alone.
    const unlock = dataDir.includes("://") ? async () => {} : await lockDatabase(dataDir);
    const client = new PGlite(dataDir);
    const liteDb = drizzle(client, { schema });
    try {
      await migrate(liteDb, { migrationsFolder });
    } catch (err) {
      await client.close().catch(() => {});
      await unlock();
      throw err;
    }
    opened = {
      db: liteDb,
      close: async () => {
        await client.close();
        await unlock();
      },
    };
  }

  try {
    await seedDatabase(opened.db, ws);
    // Only work cut off by a server restart is marked: a database that the LRU closed and opens again had no
    // work running (running work holds its workspace busy), so it is left alone.
    if (!recovered.has(ws.id)) {
      await recoverInterruptedWork(opened.db);
      recovered.add(ws.id);
    }
  } catch (err) {
    // The next request opens it again, which needs this one closed.
    await opened.close().catch(() => {});
    throw err;
  }
  return opened;
}

async function closeEntry(id: string, entry: Entry) {
  if (entries.get(id) === entry) entries.delete(id);
  const done = entry.opened.then(
    (o) => o.close(),
    () => {},
  );
  closing.set(id, done);
  try {
    await done;
  } finally {
    if (closing.get(id) === done) closing.delete(id);
  }
}

/** MAX_OPEN_WORKSPACES: how many workspace databases may stay open (default 8). */
export function maxOpenWorkspaces(): number {
  return Math.max(1, Number(process.env.MAX_OPEN_WORKSPACES) || 8);
}

/** Closes the least recently used databases beyond MAX_OPEN_WORKSPACES: never the owner's, a busy one, or one used in the last minute. */
function closeIdle(keep: string) {
  const max = maxOpenWorkspaces();
  // Tests shorten the wait; the app always waits a minute.
  const idleMs = Number(process.env.PM_WORKSPACE_IDLE_MS ?? 60_000);
  const now = Date.now();
  const candidates = [...entries]
    .filter(([id, e]) => id !== keep && !e.ws.owner && workspaceBusyCount(id) === 0 && now - e.lastUsed >= idleMs)
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  let extra = entries.size - max;
  for (const [id, entry] of candidates) {
    if (extra <= 0) break;
    void closeEntry(id, entry).catch((err) => console.error(`Closing workspace database ${id} failed:`, err));
    extra--;
  }
}

/** The database of the workspace this code runs in. */
export function getDb(): Promise<Db> {
  let ws: Workspace;
  try {
    ws = currentWorkspace();
  } catch (err) {
    return Promise.reject(err);
  }
  // Only use by people counts: a database the scheduler alone opens stays the first to close.
  const used = isSchedulerRun() ? 0 : Date.now();
  const existing = entries.get(ws.id);
  if (existing) {
    existing.lastUsed = Math.max(existing.lastUsed, used);
    return existing.opened.then((o) => o.db);
  }
  // A database still closing keeps its folder locked, so wait for that first.
  const pending = closing.get(ws.id) ?? Promise.resolve();
  const entry: Entry = { ws, lastUsed: used, opened: Promise.resolve() as unknown as Promise<Opened> };
  entry.opened = pending
    .then(() => open(ws))
    .catch((err) => {
      if (entries.get(ws.id) === entry) entries.delete(ws.id);
      throw err;
    });
  entries.set(ws.id, entry);
  closeIdle(ws.id);
  return entry.opened.then((o) => o.db);
}

/** Closes idle databases beyond MAX_OPEN_WORKSPACES now. The scheduler calls it after each workspace's visit. */
export function closeIdleDatabases() {
  closeIdle("");
}

/** Ids of the workspaces whose database is open now. */
export function openWorkspaceIds(): string[] {
  return [...entries.keys()];
}

export async function closeWorkspaceDb(id: string) {
  const entry = entries.get(id);
  if (entry) await closeEntry(id, entry);
  else await closing.get(id);
}

/** Closes every open database, the main database included. */
export async function closeDb() {
  await Promise.all([...entries].map(([id, entry]) => closeEntry(id, entry)));
  await Promise.all([...closing.values()]);
  await closeMainDb();
}

/** Runs a raw SQL statement and returns rows on both database drivers. */
export async function rawRows<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as { rows?: T[] } | T[];
  return Array.isArray(result) ? result : (result.rows ?? []);
}

export { schema };
