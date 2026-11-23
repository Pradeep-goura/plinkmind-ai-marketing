// The agent's activity feed. Each line is a real step the agent took, written as it happens.
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { AgentLogEntry } from "@/db/schema";

export { AGENT_NAME } from "./agent-name";
const KEEP = 150;

export async function agentLog(projectId: string, text: string, kind: AgentLogEntry["kind"] = "step") {
  const db = await getDb();
  const entry: AgentLogEntry = { at: new Date().toISOString(), kind, text: text.slice(0, 600) };
  await db
    .update(schema.adProjects)
    .set({ log: sql`(${schema.adProjects.log} || ${JSON.stringify([entry])}::jsonb)` })
    .where(eq(schema.adProjects.id, projectId));
  // Old lines are trimmed now and then, so the feed stays quick to load.
  const [row] = await db.select({ log: schema.adProjects.log }).from(schema.adProjects).where(eq(schema.adProjects.id, projectId));
  if (row && row.log.length > KEEP * 1.3) await db.update(schema.adProjects).set({ log: row.log.slice(-KEEP) }).where(eq(schema.adProjects.id, projectId));
}

export type Say = (text: string) => Promise<void>;
export const sayFor = (projectId: string): Say => (text) => agentLog(projectId, text).catch(() => {});
export const quiet: Say = async () => {};
