import { describe, expect, it } from "vitest";
import path from "node:path";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";

describe("database updates", () => {
  it("can run again on a database that already has the new tables, as after an earlier update", async () => {
    const db = await getDb();
    // Forget that the two newest updates ran, so they run again over the existing tables.
    await db.execute(sql`delete from drizzle.__drizzle_migrations where id in (select id from drizzle.__drizzle_migrations order by created_at desc limit 2)`);
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await expect(migrate(db as never, { migrationsFolder: path.join(process.cwd(), "drizzle") })).resolves.not.toThrow();
    const rows = await db.execute(sql`select column_name from information_schema.columns where table_name = 'ads' and column_name = 'creator_id'`);
    expect((rows as unknown as { rows: unknown[] }).rows ?? rows).toHaveLength(1);
  });
});
