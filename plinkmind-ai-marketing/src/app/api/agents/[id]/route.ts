import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { notFound, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, id));
  if (!agent) throw notFound("Agent");
  const tasks = await db
    .select({ id: schema.tasks.id, title: schema.tasks.title, status: schema.tasks.status, error: schema.tasks.error, workflowId: schema.tasks.workflowId, createdAt: schema.tasks.createdAt, finishedAt: schema.tasks.finishedAt, tokensUsed: schema.tasks.tokensUsed, kind: schema.tasks.kind, summary: sql<string>`${schema.tasks.output}->>'summary'` })
    .from(schema.tasks)
    .where(eq(schema.tasks.agentId, id))
    .orderBy(desc(schema.tasks.createdAt))
    .limit(30);
  const conversations = await db.select().from(schema.conversations).where(eq(schema.conversations.agentId, id)).orderBy(desc(schema.conversations.updatedAt)).limit(20);
  return { agent, tasks, conversations };
});

const patchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  role: z.string().trim().min(2).max(200).optional(),
  systemPrompt: z.string().trim().min(10).max(8000).optional(),
  tools: z.array(z.string()).optional(),
  resourceCategories: z.array(z.string()).optional(),
  enabled: z.boolean().optional(),
});

export const PATCH = route<{ id: string }>(async (req, { id }) => {
  const body = await parseBody(req, patchSchema);
  const db = await getDb();
  const [row] = await db.update(schema.agents).set({ ...body, updatedAt: new Date() }).where(eq(schema.agents.id, id)).returning();
  if (!row) throw notFound("Agent");
  await logActivity({ action: "Updated agent settings", detail: row.name, actor: "user" });
  return row;
});
