// One-time changes to saved data. Each runs once, when the database opens, and is marked done in settings.
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./index";
import * as schema from "./schema";
import { CASE_STUDIES, COMPANY_PROFILE, WEBSITE } from "./company-facts";

const DONE = "upgrade.plinkmind_tech";
/** Posts with these statuses have not gone out yet, so their text can still change. What went out stays as it was sent. */
const NOT_OUT = ["planned", "drafting", "awaiting_approval", "scheduled", "failed", "skipped"];
/** Pictures of these posts are drawn again with the new address. The scheduler does it, because drawing needs the open database. */
export const REDRAW = "upgrade.redraw_posts";

// The old address, with or without https:// and www., but not inside an email address, which the owner still uses.
const OLD = String.raw`(?<![@[:alnum:]._-])(https?://)?(www\.)?plinkmind\.world`;
const fixText = (column: string) => sql.raw(`regexp_replace(${column}, '${OLD}', '\\1plinkmind.tech', 'gi')`);
const fixJson = (column: string) => sql.raw(`regexp_replace(${column}::text, '${OLD}', '\\1plinkmind.tech', 'gi')::jsonb`);
const has = (column: string) => sql.raw(`${column}::text ~* '${OLD}'`);

/** plinkmind.world is gone; the company is now at plinkmind.tech. */
export async function moveToPlinkmindTech(db: Db) {
  const [done] = await db.select().from(schema.settings).where(eq(schema.settings.key, DONE));
  if (done) return;
  // A new database starts with the new facts already.
  const [seeded] = await db.select().from(schema.settings).where(eq(schema.settings.key, "seeded_v1"));
  if (seeded) {
    const redraw = await db
      .select({ id: schema.cmoPosts.id })
      .from(schema.cmoPosts)
      .where(and(inArray(schema.cmoPosts.status, ["awaiting_approval", "scheduled"]), sql`buffer_posts = '{}'::jsonb`, has("creative")));

    const text: [string, string[], string[]][] = [
      ["resources", ["text_content", "source_url", "description", "title"], []],
      ["resource_versions", ["text_content"], []],
      ["content_items", ["body", "generation_prompt"], []],
      ["content_versions", ["body"], []],
      ["ad_projects", ["url"], ["brand", "research"]],
      ["cmo_missions", [], ["plan"]],
      ["video_projects", [], ["plan"]],
      ["settings", [], ["value"]],
      // Finished agent work is still copied from, so it gets the new address too.
      ["workflows", ["final_output"], []],
      ["tasks", [], ["output"]],
    ];
    for (const [table, plain, json] of text) {
      for (const c of plain) await db.execute(sql`update ${sql.raw(table)} set ${sql.raw(c)} = ${fixText(c)} where ${has(c)}`);
      for (const c of json) await db.execute(sql`update ${sql.raw(table)} set ${sql.raw(c)} = ${fixJson(c)} where ${has(c)}`);
    }
    // A post Buffer already holds keeps the text Buffer has.
    const notOut = sql.raw(`status in ('${NOT_OUT.join("','")}') and buffer_posts = '{}'::jsonb`);
    for (const c of ["caption", "linkedin_text", "brief", "on_image_text", "image_prompt", "review_notes"]) {
      await db.execute(sql`update cmo_posts set ${sql.raw(c)} = ${fixText(c)} where ${notOut} and ${has(c)}`);
    }
    for (const c of ["scenes", "article", "creative"]) {
      await db.execute(sql`update cmo_posts set ${sql.raw(c)} = ${fixJson(c)} where ${notOut} and ${has(c)}`);
    }

    // The starting files, if nobody edited them, get the facts from the new website.
    await refresh(db, "Plinkmind company profile", { textContent: COMPANY_PROFILE, sourceUrl: WEBSITE });
    await refresh(db, "Project names on the website (confirm before using as proof)", { title: "Case studies on plinkmind.tech", trustLevel: "verified_company", textContent: CASE_STUDIES, sourceUrl: "https://plinkmind.tech/work" });
    if (redraw.length) await db.insert(schema.settings).values({ key: REDRAW, value: redraw.map((r) => r.id) }).onConflictDoUpdate({ target: schema.settings.key, set: { value: redraw.map((r) => r.id) } });
  }
  await db.insert(schema.settings).values({ key: DONE, value: true }).onConflictDoNothing();
}

/** Replaces a starting file that still has only its first version. An edited one is left alone. */
async function refresh(db: Db, title: string, fields: { title?: string; trustLevel?: string; textContent: string; sourceUrl: string }) {
  const [row] = await db.select().from(schema.resources).where(and(eq(schema.resources.title, title), eq(schema.resources.createdBy, "setup")));
  if (!row) return;
  const versions = await db.select({ id: schema.resourceVersions.id }).from(schema.resourceVersions).where(eq(schema.resourceVersions.resourceId, row.id));
  if (versions.length > 1) return;
  const [now] = await db.update(schema.resources).set({ ...fields, updatedAt: new Date() }).where(eq(schema.resources.id, row.id)).returning();
  await db.insert(schema.resourceVersions).values({ resourceId: row.id, version: 2, title: now.title, trustLevel: now.trustLevel, textContent: now.textContent, note: "Updated from plinkmind.tech", createdBy: "setup" });
}
