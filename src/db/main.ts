// Opens the main database once: users, workspaces, WhatsApp numbers and admin settings.
// Built-in Postgres (PGlite) at `MAIN_PGLITE_DIR || data/main/pg`; with a postgres:// DATABASE_URL, a database
// named `pm_main` on the same server; with memory:// (tests), in memory.
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { lockDatabase } from "./lock";
import * as mainSchema from "./main-schema";

export type MainDb = PgliteDatabase<typeof mainSchema>;

type Opened = { db: MainDb; close: () => Promise<void> };

// Kept on globalThis so a reloaded module in development reuses the open database.
const store = globalThis as unknown as { __pmMainDb?: Promise<Opened>; __pmMainDbClosing?: Promise<void> };

export const MAIN_DB_NAME = "pm_main";

/** Creates the `pm_main` database on the Postgres server if it is missing, and returns its address. */
async function mainPostgresUrl(serverUrl: string): Promise<string> {
  const { default: postgres } = await import("postgres");
  const admin = postgres(serverUrl, { prepare: false, max: 1, onnotice: () => {} });
  try {
    const found = await admin`select 1 from pg_database where datname = ${MAIN_DB_NAME}`;
    if (found.length === 0) {
      await admin.unsafe(`CREATE DATABASE "${MAIN_DB_NAME}"`).catch((err: { code?: string }) => {
        if (err.code !== "42P04") throw err; // Created by another process a moment ago.
      });
    }
  } finally {
    await admin.end();
  }
  const url = new URL(serverUrl);
  url.pathname = `/${MAIN_DB_NAME}`;
  return url.toString();
}

async function open(): Promise<Opened> {
  const serverUrl = process.env.DATABASE_URL?.trim() || "";
  const migrationsFolder = path.join(process.cwd(), "drizzle-main");

  if (serverUrl.startsWith("postgres")) {
    const url = await mainPostgresUrl(serverUrl);
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const client = postgres(url, { prepare: false, max: 3, onnotice: () => {} });
    const pgDb = drizzle(client, { schema: mainSchema });
    try {
      await migrate(pgDb, { migrationsFolder });
    } catch (err) {
      await client.end().catch(() => {});
      throw err;
    }
    return { db: pgDb as unknown as MainDb, close: async () => client.end() };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  let dataDir = "memory://";
  if (!serverUrl.startsWith("memory://")) {
    dataDir = process.env.MAIN_PGLITE_DIR || path.join(process.cwd(), "data", "main", "pg");
    mkdirSync(dataDir, { recursive: true });
  }
  const unlock = dataDir.includes("://") ? async () => {} : await lockDatabase(dataDir);
  const client = new PGlite(dataDir);
  const liteDb = drizzle(client, { schema: mainSchema });
  try {
    await migrate(liteDb, { migrationsFolder });
  } catch (err) {
    await client.close().catch(() => {});
    await unlock();
    throw err;
  }
  return {
    db: liteDb,
    close: async () => {
      await client.close();
      await unlock();
    },
  };
}

/** The main database, opened and migrated on first use. */
export function getMainDb(): Promise<MainDb> {
  if (!store.__pmMainDb) {
    // A database still closing keeps its folder locked, so wait for that first.
    const opening = (store.__pmMainDbClosing ?? Promise.resolve()).then(open);
    store.__pmMainDb = opening;
    opening.catch(() => {
      if (store.__pmMainDb === opening) store.__pmMainDb = undefined;
    });
  }
  return store.__pmMainDb.then((o) => o.db);
}

/** Closes the main database. A database in memory is gone afterwards; the next use starts empty. */
export async function closeMainDb() {
  const opened = store.__pmMainDb;
  if (opened) {
    store.__pmMainDb = undefined;
    const done = opened.then(
      (o) => o.close(),
      () => {},
    );
    store.__pmMainDbClosing = done;
    try {
      await done;
    } finally {
      if (store.__pmMainDbClosing === done) store.__pmMainDbClosing = undefined;
    }
  } else {
    await store.__pmMainDbClosing;
  }
}

export { mainSchema };
