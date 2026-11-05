import { asc, desc, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { route } from "@/lib/api";

export const GET = route(async () => {
  const db = await getDb();
  const workflows = await db.select().from(schema.workflows).orderBy(desc(schema.workflows.createdAt)).limit(50);
  const tasks = workflows.length
    ? await db.select({ workflowId: schema.tasks.workflowId, status: schema.tasks.status, agentId: schema.tasks.agentId, kind: schema.tasks.kind }).from(schema.tasks).where(inArray(schema.tasks.workflowId, workflows.map((w) => w.id))).orderBy(asc(schema.tasks.position))
    : [];
  return workflows.map(({ finalOutput, ...w }) => ({ ...w, steps: tasks.filter((t) => t.workflowId === w.id && t.kind === "step") }));
});
