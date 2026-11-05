import { and, desc, eq, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { route } from "@/lib/api";

export const GET = route(async (req) => {
  const status = req.nextUrl.searchParams.get("status");
  const agentId = req.nextUrl.searchParams.get("agentId");
  const conditions: SQL[] = [];
  if (status) conditions.push(eq(schema.tasks.status, status));
  if (agentId) conditions.push(eq(schema.tasks.agentId, agentId));
  const db = await getDb();
  return db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      status: schema.tasks.status,
      agentId: schema.tasks.agentId,
      kind: schema.tasks.kind,
      error: schema.tasks.error,
      attempts: schema.tasks.attempts,
      revisionCount: schema.tasks.revisionCount,
      tokensUsed: schema.tasks.tokensUsed,
      createdAt: schema.tasks.createdAt,
      startedAt: schema.tasks.startedAt,
      finishedAt: schema.tasks.finishedAt,
      workflowId: schema.tasks.workflowId,
      workflowTitle: schema.workflows.title,
      workflowStatus: schema.workflows.status,
    })
    .from(schema.tasks)
    .innerJoin(schema.workflows, eq(schema.tasks.workflowId, schema.workflows.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(schema.tasks.createdAt))
    .limit(200);
});
