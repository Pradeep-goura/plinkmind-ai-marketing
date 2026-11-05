import { asc, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { ALL_TOOL_NAMES } from "@/ai/tools";
import { RESOURCE_CATEGORIES } from "@/ai/agent-definitions";

export const GET = route(async () => {
  const db = await getDb();
  const agents = await db.select().from(schema.agents).orderBy(asc(schema.agents.sortOrder));
  const stats = await db
    .select({ agentId: schema.tasks.agentId, status: schema.tasks.status, count: sql<number>`count(*)::int` })
    .from(schema.tasks)
    .groupBy(schema.tasks.agentId, schema.tasks.status);
  return {
    agents: agents.map((a) => ({ ...a, taskCounts: Object.fromEntries(stats.filter((s) => s.agentId === a.id).map((s) => [s.status, s.count])) })),
    availableTools: ALL_TOOL_NAMES,
    categories: RESOURCE_CATEGORIES,
  };
});

const createSchema = z.object({
  name: z.string().trim().min(2).max(60),
  role: z.string().trim().min(2).max(200),
  systemPrompt: z.string().trim().min(10).max(8000),
});

export const POST = route(async (req) => {
  const body = await parseBody(req, createSchema);
  const db = await getDb();
  const id = body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!id) throw new ApiError(400, "Use letters or numbers in the agent's name.", "VALIDATION");
  const [row] = await db
    .insert(schema.agents)
    .values({ ...body, id, tools: ["search_resources", "read_resource", "request_info"], resourceCategories: [...RESOURCE_CATEGORIES], color: "#475569" })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new ApiError(409, "An agent with that name already exists.", "DUPLICATE");
  await logActivity({ action: "Added agent", detail: row.name, actor: "user" });
  return row;
});
