// Deleting with a way back. A deleted row is kept in the `trash` table together with every row the database deletes
// along with it, so Undo puts all of it back as it was. Nothing else in the app has to know about deleted things.
import { desc, eq, lt, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "@/db";
import type { TrashLink, TrashRow } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { logActivity } from "@/lib/activity";
import { getStorage } from "@/lib/storage";

export const KEEP_DAYS = 30;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Rule = { child: string; col: string; parent: string; rule: string };

// PGlite answers with { rows }, postgres.js with the list itself.
const rowsOf = <T>(res: unknown) => (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as T[];
const name = (s: string) => {
  if (!/^[a-z_]+$/.test(s)) throw new Error(`Not a table or column name: ${s}`);
  return sql.raw(`"${s}"`);
};

/** What the database does with the rows that point at a deleted one: "c" deletes them too, "n" empties the link. */
async function links(tx: Tx): Promise<Rule[]> {
  return rowsOf<Rule>(await tx.execute(sql`
    select c.conrelid::regclass::text as child, a.attname::text as col, c.confrelid::regclass::text as parent, c.confdeltype::text as rule
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and array_length(c.conkey, 1) = 1 and c.connamespace = 'public'::regnamespace`));
}

/** Deletes one row and what belongs to it, and keeps it all for 30 days. Returns the id that restores it. */
export async function moveToTrash(input: { table: string; id: string; kind: string; label: string; files?: string[] }): Promise<string> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const rules = await links(tx);
    const rows: TrashRow[] = [];
    const loose: TrashLink[] = [];
    const seen = new Set<string>();
    const take = async (table: string, column: string, value: string) => {
      const found = rowsOf<{ row: Record<string, unknown> }>(await tx.execute(sql`select to_jsonb(t) as row from ${name(table)} t where t.${name(column)}::text = ${value} for update`));
      for (const { row } of found) {
        const id = typeof row.id === "string" ? row.id : JSON.stringify(row);
        if (seen.has(`${table}:${id}`)) continue;
        seen.add(`${table}:${id}`);
        rows.push({ table, row });
        for (const r of rules) {
          if (r.parent !== table || typeof row.id !== "string") continue;
          if (r.rule === "c") await take(r.child, r.col, row.id);
          else if (r.rule === "n") {
            const pointing = rowsOf<{ id: string }>(await tx.execute(sql`select id::text as id from ${name(r.child)} where ${name(r.col)}::text = ${row.id}`));
            loose.push(...pointing.map((p) => ({ table: r.child, id: p.id, column: r.col, value: row.id as string })));
          }
        }
      }
    };
    await take(input.table, "id", input.id);
    if (!rows.length) throw new ApiError(404, "It is already gone.", "NOT_FOUND");
    const [kept] = await tx.insert(schema.trash).values({ kind: input.kind, label: input.label.slice(0, 200), rows, links: loose, files: input.files ?? [] }).returning({ id: schema.trash.id });
    await tx.execute(sql`delete from ${name(input.table)} where id::text = ${input.id}`);
    return kept.id;
  });
}

/** Puts a deleted thing back, with everything that was deleted along with it. */
export async function restore(trashId: string): Promise<{ kind: string; label: string }> {
  const db = await getDb();
  let item: { kind: string; label: string };
  try {
    item = await db.transaction(async (tx) => {
      const [t] = await tx.delete(schema.trash).where(eq(schema.trash.id, trashId)).returning();
      if (!t) throw new ApiError(404, "This can no longer be restored.", "NOT_FOUND");
      // A row inside the group may point at one that comes later, so links that may be empty are filled in last.
      const rules = await links(tx);
      const inGroup = new Set(t.rows.map((r) => `${r.table}:${String(r.row.id)}`));
      const later: TrashLink[] = [...t.links];
      for (const { table, row } of t.rows) {
        const fields = { ...row };
        for (const r of rules) {
          const to = fields[r.col];
          if (r.child !== table || r.rule !== "n" || typeof to !== "string") continue;
          fields[r.col] = null;
          if (inGroup.has(`${r.parent}:${to}`)) continue; // Already in `links`, or added below.
          later.push({ table, id: String(row.id), column: r.col, value: to });
        }
        await tx.execute(sql`insert into ${name(table)} select * from jsonb_populate_record(null::${name(table)}, ${JSON.stringify(fields)}::jsonb)`);
      }
      for (const l of later) {
        const parent = rules.find((r) => r.child === l.table && r.col === l.column)?.parent;
        if (!parent) continue;
        // Only an empty link is filled, and only when the thing it pointed at still exists.
        await tx.execute(sql`update ${name(l.table)} set ${name(l.column)} = ${l.value}::uuid where id::text = ${l.id} and ${name(l.column)} is null and exists (select 1 from ${name(parent)} p where p.id::text = ${l.value})`);
      }
      return { kind: t.kind, label: t.label };
    });
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23503") throw new ApiError(409, "What this belonged to was deleted too. Restore that first.", "PARENT_GONE");
    if (code === "23505") throw new ApiError(409, "Something newer has taken its place, so it cannot be restored.", "REPLACED");
    throw err;
  }
  await logActivity({ action: `${item.kind} restored`, detail: item.label, actor: "user" });
  return item;
}

export async function listTrash() {
  await emptyOldTrash();
  const db = await getDb();
  return db.select({ id: schema.trash.id, kind: schema.trash.kind, label: schema.trash.label, createdAt: schema.trash.createdAt }).from(schema.trash).orderBy(desc(schema.trash.createdAt)).limit(100);
}

/** Removes what was deleted more than 30 days ago for good, with its files. */
export async function emptyOldTrash(now = new Date()): Promise<number> {
  const db = await getDb();
  const old = await db.delete(schema.trash).where(lt(schema.trash.createdAt, new Date(now.getTime() - KEEP_DAYS * 86400000))).returning({ files: schema.trash.files });
  for (const key of old.flatMap((t) => t.files)) await getStorage().remove(key).catch(() => {});
  return old.length;
}
