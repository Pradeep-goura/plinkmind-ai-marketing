import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { notFound, parseBody, route } from "@/lib/api";
import { cancelWorkflow, retryWorkflow } from "@/orchestrator/engine";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [workflow] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, id));
  if (!workflow) throw notFound("Workflow");
  const tasks = await db.select().from(schema.tasks).where(eq(schema.tasks.workflowId, id)).orderBy(asc(schema.tasks.position), asc(schema.tasks.createdAt));
  const dependencies = tasks.length ? await db.select().from(schema.taskDependencies).where(inArray(schema.taskDependencies.taskId, tasks.map((t) => t.id))) : [];
  const messages = await db.select().from(schema.agentMessages).where(eq(schema.agentMessages.workflowId, id)).orderBy(asc(schema.agentMessages.createdAt));
  const logs = await db.select().from(schema.activityLog).where(eq(schema.activityLog.workflowId, id)).orderBy(asc(schema.activityLog.createdAt));
  const content = await db.select({ id: schema.contentItems.id, title: schema.contentItems.title, contentType: schema.contentItems.contentType, platform: schema.contentItems.platform, approvalStatus: schema.contentItems.approvalStatus }).from(schema.contentItems).where(eq(schema.contentItems.workflowId, id));
  const resources = await db.select({ id: schema.resources.id, title: schema.resources.title, createdBy: schema.resources.createdBy, trustLevel: schema.resources.trustLevel }).from(schema.resources).where(eq(schema.resources.workflowId, id));
  return { workflow, tasks, dependencies, messages, logs, content, resources };
});

export const POST = route<{ id: string }>(async (req, { id }) => {
  const { action } = await parseBody(req, z.object({ action: z.enum(["cancel", "retry"]) }));
  const result = action === "cancel" ? await cancelWorkflow(id) : await retryWorkflow(id);
  if (!result) throw notFound("Workflow");
  return { ok: true };
});
