import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { notFound, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { startWorkflow } from "@/orchestrator/engine";

export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("generate", 60, 60000);
  const body = await parseBody(req, z.object({ title: z.string().trim().min(2).max(160), instructions: z.string().trim().min(5).max(8000) }));
  const db = await getDb();
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, id));
  if (!agent) throw notFound("Agent");
  const wf = await startWorkflow({
    objective: body.instructions,
    title: body.title,
    source: "agent_assignment",
    tasks: [{ key: "task", agent_id: id, title: body.title, instructions: body.instructions, depends_on: [], review: false }],
  });
  return { workflowId: wf.id };
});
