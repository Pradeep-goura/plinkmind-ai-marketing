import { asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { notFound, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { rateLimit } from "@/lib/rate-limit";
import { startWorkflow } from "@/orchestrator/engine";
import { getAnalytics, metricsSummaryForAgent } from "@/services/analytics";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [campaign] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, id));
  if (!campaign) throw notFound("Campaign");
  const workflows = await db.select().from(schema.workflows).where(eq(schema.workflows.campaignId, id)).orderBy(desc(schema.workflows.createdAt));
  const tasks = workflows.length
    ? await db.select({ id: schema.tasks.id, title: schema.tasks.title, status: schema.tasks.status, agentId: schema.tasks.agentId, workflowId: schema.tasks.workflowId, kind: schema.tasks.kind }).from(schema.tasks).where(inArray(schema.tasks.workflowId, workflows.map((w) => w.id))).orderBy(asc(schema.tasks.position))
    : [];
  const content = await db.select({ id: schema.contentItems.id, title: schema.contentItems.title, contentType: schema.contentItems.contentType, platform: schema.contentItems.platform, approvalStatus: schema.contentItems.approvalStatus, publicationStatus: schema.contentItems.publicationStatus, scheduledFor: schema.contentItems.scheduledFor }).from(schema.contentItems).where(eq(schema.contentItems.campaignId, id)).orderBy(desc(schema.contentItems.updatedAt));
  const resources = await db.select({ id: schema.resources.id, title: schema.resources.title, mimeType: schema.resources.mimeType, trustLevel: schema.resources.trustLevel }).from(schema.resources).where(eq(schema.resources.campaignId, id)).orderBy(desc(schema.resources.updatedAt));
  const analytics = await getAnalytics({ campaignId: id });
  return { campaign, workflows: workflows.map(({ finalOutput, ...w }) => w), tasks, content, resources, totals: analytics.totals };
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  objective: z.string().max(1000).optional(),
  audience: z.string().max(1000).optional(),
  market: z.string().max(200).optional(),
  channels: z.array(z.string().max(60)).optional(),
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  budget: z.string().max(60).nullish(),
  kpis: z.string().max(2000).optional(),
  status: z.enum(["draft", "active", "paused", "completed"]).optional(),
});

export const PATCH = route<{ id: string }>(async (req, { id }) => {
  const body = await parseBody(req, patchSchema);
  const db = await getDb();
  const [row] = await db.update(schema.campaigns).set({ ...body, updatedAt: new Date() }).where(eq(schema.campaigns.id, id)).returning();
  if (!row) throw notFound("Campaign");
  await logActivity({ action: "Updated campaign", detail: row.name, actor: "user" });
  return row;
});

/** Runs the team on this campaign: generates its plan, or reviews its imported results. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("generate", 60, 60000);
  const { action } = await parseBody(req, z.object({ action: z.enum(["generate_plan", "performance_review"]) }));
  const db = await getDb();
  const [c] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, id));
  if (!c) throw notFound("Campaign");
  const details = `Campaign: ${c.name}\nObjective: ${c.objective || "not set"}\nAudience: ${c.audience || "not set"}\nMarket: ${c.market || "not set"}\nChannels: ${c.channels.join(", ") || "not set"}\nDates: ${c.startDate ?? "?"} to ${c.endDate ?? "?"}\nKPIs: ${c.kpis || "not set"}`;
  if (action === "generate_plan") {
    const wf = await startWorkflow({ objective: details, title: `Plan: ${c.name}`, source: "campaign", campaignId: id, templateId: "campaign" });
    return { workflowId: wf.id };
  }
  const summary = await metricsSummaryForAgent(id);
  const instructions = summary
    ? `Review this campaign's performance using only this data. Identify weak areas, state a testable hypothesis for each and propose two variations to test.\n\n${summary}`
    : "No metrics have been imported for this campaign. State that performance cannot be assessed yet, and list exactly what data to collect.";
  const wf = await startWorkflow({
    objective: `${details}\n\n${instructions}`,
    title: `Performance review: ${c.name}`,
    source: "campaign",
    campaignId: id,
    meta: { contentSpec: { contentType: "report", title: `Performance review: ${c.name}` } },
    tasks: [{ key: "review", agent_id: "analytics", title: "Review campaign performance", instructions, depends_on: [], review: false }],
  });
  return { workflowId: wf.id };
});
