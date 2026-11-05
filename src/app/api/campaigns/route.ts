import { desc, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";

const campaignFields = z.object({
  name: z.string().trim().min(1, "Enter a campaign name.").max(160),
  objective: z.string().max(1000).default(""),
  audience: z.string().max(1000).default(""),
  market: z.string().max(200).default(""),
  channels: z.array(z.string().max(60)).default([]),
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  budget: z.string().max(60).nullish(),
  kpis: z.string().max(2000).default(""),
  status: z.enum(["draft", "active", "paused", "completed"]).default("draft"),
});

export const GET = route(async () => {
  const db = await getDb();
  const campaigns = await db.select().from(schema.campaigns).orderBy(desc(schema.campaigns.updatedAt));
  const ids = campaigns.map((c) => c.id);
  if (!ids.length) return [];
  const tasks = await db
    .select({ campaignId: schema.workflows.campaignId, status: schema.tasks.status, count: sql<number>`count(*)::int` })
    .from(schema.tasks)
    .innerJoin(schema.workflows, sql`${schema.tasks.workflowId} = ${schema.workflows.id}`)
    .where(inArray(schema.workflows.campaignId, ids))
    .groupBy(schema.workflows.campaignId, schema.tasks.status);
  const content = await db.select({ campaignId: schema.contentItems.campaignId, count: sql<number>`count(*)::int` }).from(schema.contentItems).where(inArray(schema.contentItems.campaignId, ids)).groupBy(schema.contentItems.campaignId);
  return campaigns.map((c) => {
    const own = tasks.filter((t) => t.campaignId === c.id);
    return {
      ...c,
      tasksTotal: own.reduce((n, t) => n + t.count, 0),
      tasksCompleted: own.find((t) => t.status === "COMPLETED")?.count ?? 0,
      contentCount: content.find((x) => x.campaignId === c.id)?.count ?? 0,
    };
  });
});

export const POST = route(async (req) => {
  const body = await parseBody(req, campaignFields);
  const db = await getDb();
  const [row] = await db.insert(schema.campaigns).values(body).returning();
  await logActivity({ action: "Created campaign", detail: row.name, actor: "user" });
  return row;
});
