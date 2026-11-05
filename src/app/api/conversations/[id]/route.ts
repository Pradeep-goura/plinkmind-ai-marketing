import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { notFound, parseBody, route } from "@/lib/api";
import { getLlmConfig } from "@/lib/settings";
import { LlmError, type ChatMessage } from "@/ai/llm";
import { runAgent } from "@/ai/runner";
import { rateLimit } from "@/lib/rate-limit";
import { startWorkflow } from "@/orchestrator/engine";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [conversation] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, id));
  if (!conversation) throw notFound("Conversation");
  const messages = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.conversationId, id)).orderBy(asc(schema.chatMessages.createdAt));
  const workflows = await db.select().from(schema.workflows).where(eq(schema.workflows.conversationId, id)).orderBy(asc(schema.workflows.createdAt));
  const tasks = workflows.length
    ? await db
        .select({ id: schema.tasks.id, workflowId: schema.tasks.workflowId, agentId: schema.tasks.agentId, title: schema.tasks.title, status: schema.tasks.status, error: schema.tasks.error, kind: schema.tasks.kind, position: schema.tasks.position })
        .from(schema.tasks)
        .where(inArray(schema.tasks.workflowId, workflows.map((w) => w.id)))
        .orderBy(asc(schema.tasks.position))
    : [];
  return { conversation, messages, workflows: workflows.map((w) => ({ ...w, tasks: tasks.filter((t) => t.workflowId === w.id) })) };
});

const sendSchema = z.object({
  content: z.string().trim().min(1, "Write a message first.").max(8000),
  templateId: z.string().optional(),
  campaignId: z.string().uuid().optional(),
});

export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("generate", 60, 60000);
  const body = await parseBody(req, sendSchema);
  const db = await getDb();
  const [conversation] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, id));
  if (!conversation) throw notFound("Conversation");
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, conversation.agentId));
  if (!agent) throw notFound("Agent");

  // Check first so that a missing key gives a clear message and the text stays in the box.
  const config = await getLlmConfig();
  if (config.problem) throw new LlmError("NOT_CONFIGURED", config.problem);

  const [userMessage] = await db.insert(schema.chatMessages).values({ conversationId: id, role: "user", content: body.content }).returning();
  const isNew = conversation.title === "New conversation";
  await db.update(schema.conversations).set({ updatedAt: new Date(), ...(isNew ? { title: body.content.slice(0, 70) } : {}) }).where(eq(schema.conversations.id, id));

  if (agent.isCommander) {
    // The Commander works in the background. The page follows progress as it happens.
    const wf = await startWorkflow({ objective: body.content, source: "commander", conversationId: id, templateId: body.templateId, campaignId: body.campaignId });
    await db.update(schema.chatMessages).set({ workflowId: wf.id }).where(eq(schema.chatMessages.id, userMessage.id));
    return { mode: "workflow", workflowId: wf.id };
  }

  const history = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.conversationId, id)).orderBy(asc(schema.chatMessages.createdAt));
  const messages: ChatMessage[] = history
    .filter((m) => m.role !== "error")
    .slice(-12)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content.slice(0, 4000) }));
  try {
    const result = await runAgent({ agent, mode: "chat", messages, retrievalQuery: body.content, signal: AbortSignal.timeout(180000) });
    await db.insert(schema.chatMessages).values({ conversationId: id, role: "assistant", content: result.text || "The agent returned an empty reply." });
    return { mode: "chat" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "The agent could not reply.";
    await db.insert(schema.chatMessages).values({ conversationId: id, role: "error", content: message });
    return { mode: "chat", error: message };
  }
});
