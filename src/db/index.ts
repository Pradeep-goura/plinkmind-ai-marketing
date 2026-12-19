// Opens the database once, applies migrations and adds the starting data.
// Empty DATABASE_URL = built-in local Postgres (PGlite). postgres:// = Supabase or any Postgres server.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { lockDatabase } from "./lock";
import * as schema from "./schema";
import { seedDatabase, recoverInterruptedWork } from "./seed";

export type Db = PgliteDatabase<typeof schema>;

const store = globalThis as unknown as { __pmDb?: Promise<Db>; __pmDbClose?: () => Promise<void> };

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL?.trim() || "";
  const migrationsFolder = path.join(process.cwd(), "drizzle");

  let db: Db;
  if (url.startsWith("postgres")) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    // prepare:false is required by Supabase's connection pooler.
    const client = postgres(url, { prepare: false, max: 5, onnotice: () => {} });
    const pgDb = drizzle(client, { schema });
    await migrate(pgDb, { migrationsFolder });
    store.__pmDbClose = async () => client.end();
    db = pgDb as unknown as Db;
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    let dataDir = url;
    if (!url) {
      dataDir = process.env.PGLITE_DIR || path.join(process.cwd(), "data", "pg");
      mkdirSync(dataDir, { recursive: true });
    }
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
    store.__pmDbClose = async () => {
      await client.close();
      await unlock();
    };
    db = liteDb;
  }

  try {
    await seedDatabase(db);
    await recoverInterruptedWork(db);
  } catch (err) {
    // The next request opens it again, which needs this one closed.
    await closeDb().catch(() => {});
    throw err;
  }
  return db;
}

export function getDb(): Promise<Db> {
  if (!store.__pmDb) {
    store.__pmDb = open().catch((err) => {
      store.__pmDb = undefined;
      throw err;
    });
  }
  return store.__pmDb;
}

export async function closeDb() {
  await store.__pmDbClose?.();
  store.__pmDb = undefined;
  store.__pmDbClose = undefined;
}

/** Runs a raw SQL statement and returns rows on both database drivers. */
export async function rawRows<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as { rows?: T[] } | T[];
  return Array.isArray(result) ? result : (result.rows ?? []);
}

export { schema };
