import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { route } from "@/lib/api";
import { getLimits, getLlmConfig } from "@/lib/settings";

export const GET = route(async () => {
  const db = await getDb();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [taskCounts, workflows, activity, review, upcoming, usage, campaigns, resources, metrics, llm, limits, agents] = await Promise.all([
    db.select({ status: schema.tasks.status, count: sql<number>`count(*)::int` }).from(schema.tasks).groupBy(schema.tasks.status),
    db.select().from(schema.workflows).orderBy(desc(schema.workflows.createdAt)).limit(6),
    db.select().from(schema.activityLog).orderBy(desc(schema.activityLog.createdAt)).limit(10),
    db.select().from(schema.contentItems).where(and(eq(schema.contentItems.archived, false), inArray(schema.contentItems.approvalStatus, ["draft", "review"]))).orderBy(desc(schema.contentItems.updatedAt)).limit(5),
    db.select().from(schema.contentItems).where(and(eq(schema.contentItems.publicationStatus, "scheduled"), gte(schema.contentItems.scheduledFor, startOfDay))).orderBy(schema.contentItems.scheduledFor).limit(5),
    db.select({ tokens: sql<number>`coalesce(sum(${schema.usageLog.inputTokens} + ${schema.usageLog.outputTokens}), 0)::int` }).from(schema.usageLog).where(gte(schema.usageLog.createdAt, startOfDay)),
    db.select({ count: sql<number>`count(*)::int` }).from(schema.campaigns).where(inArray(schema.campaigns.status, ["draft", "active"])),
    db.select({ count: sql<number>`count(*)::int` }).from(schema.resources).where(eq(schema.resources.status, "active")),
    db.select({ count: sql<number>`count(*)::int` }).from(schema.metrics),
    getLlmConfig(),
    getLimits(),
    db.select({ id: schema.agents.id, name: schema.agents.name, color: schema.agents.color }).from(schema.agents).orderBy(schema.agents.sortOrder),
  ]);
  const taskIds = await db.select({ workflowId: schema.tasks.workflowId, agentId: schema.tasks.agentId, status: schema.tasks.status, position: schema.tasks.position, kind: schema.tasks.kind }).from(schema.tasks).where(inArray(schema.tasks.workflowId, workflows.length ? workflows.map((w) => w.id) : ["00000000-0000-0000-0000-000000000000"])).orderBy(schema.tasks.position);
  const [contentTotal] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.contentItems).where(eq(schema.contentItems.archived, false));
  return {
    llmProblem: llm.problem,
    tasks: Object.fromEntries(taskCounts.map((t) => [t.status, t.count])),
    workflows: workflows.map((w) => ({ ...w, steps: taskIds.filter((t) => t.workflowId === w.id && t.kind === "step") })),
    activity,
    review,
    upcoming,
    tokensToday: usage[0].tokens,
    dailyTokenLimit: limits.dailyTokenLimit,
    counts: { campaigns: campaigns[0].count, resources: resources[0].count, content: contentTotal.count, metrics: metrics[0].count },
    agents,
  };
});
