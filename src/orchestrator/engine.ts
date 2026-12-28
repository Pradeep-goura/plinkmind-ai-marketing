// The heart of the app: creates tasks, passes real outputs between agents, and tracks every state change.
// Task lifecycle: PENDING -> RUNNING -> REVIEW -> COMPLETED, with FAILED and CANCELLED where applicable.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { inBackground } from "@/workspace/context";
import type { WorkflowMeta } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { getLimits, getLlmConfig } from "@/lib/settings";
import { COMMANDER_ID } from "@/ai/agent-definitions";
import { LlmError } from "@/ai/llm";
import { extractJson, type AgentOutput } from "@/ai/output";
import { companyRules, continueIfCutOff, InvalidOutputError, meteredChat, runAgent, type AgentRow } from "@/ai/runner";
import { workspaceStrategyText } from "@/cmo/strategy";
import { createTextResource } from "@/services/resources";
import { saveWorkflowDeliverables } from "@/services/content";
import { z } from "zod";
import { planSchema, plannerPrompt, validatePlanTasks, type PlanTask } from "./plan";
import { WORKFLOW_TEMPLATES } from "./templates";

type TaskRow = typeof schema.tasks.$inferSelect;
type WorkflowRow = typeof schema.workflows.$inferSelect;

type Running = { controller: AbortController; done: Promise<void> };
const store = globalThis as unknown as { __pmRunning?: Map<string, Running> };
const running = (store.__pmRunning ??= new Map());

const MAX_AUTO_ATTEMPTS = 2;

async function sendMessage(m: { workflowId: string; taskId?: string | null; from: string; to: string; type: string; subject: string; body?: string }) {
  const db = await getDb();
  await db.insert(schema.agentMessages).values({ workflowId: m.workflowId, taskId: m.taskId ?? null, fromAgentId: m.from, toAgentId: m.to, type: m.type, subject: m.subject, body: m.body ?? "" });
}

function launch(workflowId: string) {
  if (running.has(workflowId)) return;
  const controller = new AbortController();
  // Held in the workspace until it ends, so the request ending does not let its database close.
  const done = inBackground(() =>
    runWorkflow(workflowId, controller.signal).catch(async (err) => {
      await failWorkflow(workflowId, describeError(err));
    }),
  ).finally(() => {
    running.delete(workflowId);
  });
  running.set(workflowId, { controller, done });
}

/** Lets tests and scripts wait until background work has stopped. */
export async function waitForWorkflow(workflowId: string) {
  await running.get(workflowId)?.done;
}

function describeError(err: unknown) {
  return err instanceof Error ? err.message : "An unknown error occurred.";
}

type CreateOptions = {
  objective: string;
  title?: string;
  source: string;
  conversationId?: string | null;
  campaignId?: string | null;
  templateId?: string | null;
  meta?: WorkflowMeta;
  tasks?: PlanTask[];
};

/** Creates a workflow. Without tasks, the Commander plans it first. */
export async function startWorkflow(opts: CreateOptions) {
  const config = await getLlmConfig();
  if (config.problem) throw new LlmError("NOT_CONFIGURED", config.problem);
  const db = await getDb();

  const template = opts.templateId ? WORKFLOW_TEMPLATES.find((t) => t.id === opts.templateId) : undefined;
  if (opts.templateId && !template) throw new Error("Unknown workflow template.");
  let campaignId = opts.campaignId ?? null;
  if (template?.createsCampaign && !campaignId) {
    const [campaign] = await db.insert(schema.campaigns).values({ name: opts.objective.slice(0, 80), objective: opts.objective }).returning();
    campaignId = campaign.id;
  }

  const [workflow] = await db
    .insert(schema.workflows)
    .values({
      title: opts.title ?? template?.name ?? "Planning",
      objective: opts.objective,
      source: opts.source,
      templateId: opts.templateId,
      conversationId: opts.conversationId,
      campaignId,
      meta: opts.meta ?? {},
    })
    .returning();
  const planned = opts.tasks ?? template?.build(opts.objective);
  if (planned) await insertTasks(workflow.id, planned);
  await logActivity({ action: "Workflow created", detail: workflow.title, actor: "user", workflowId: workflow.id });
  launch(workflow.id);
  return workflow;
}

async function insertTasks(workflowId: string, plan: PlanTask[]) {
  const db = await getDb();
  const limits = await getLimits();
  const agents = await db.select().from(schema.agents).where(eq(schema.agents.enabled, true));
  validatePlanTasks(plan, agents.map((a) => a.id), limits.maxTasksPerWorkflow);

  const ids = new Map<string, string>();
  for (const [position, t] of plan.entries()) {
    const [row] = await db
      .insert(schema.tasks)
      .values({ workflowId, key: t.key, agentId: t.agent_id, title: t.title, instructions: t.instructions, position, reviewRequired: t.review })
      .returning();
    ids.set(t.key, row.id);
  }
  for (const t of plan) {
    for (const dep of t.depends_on) await db.insert(schema.taskDependencies).values({ taskId: ids.get(t.key)!, dependsOnTaskId: ids.get(dep)! });
  }
}

async function getAgent(id: string): Promise<AgentRow> {
  const db = await getDb();
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, id));
  if (!agent) throw new Error(`Agent "${id}" not found.`);
  return agent;
}

async function isCancelled(workflowId: string) {
  const db = await getDb();
  const [wf] = await db.select({ status: schema.workflows.status }).from(schema.workflows).where(eq(schema.workflows.id, workflowId));
  return !wf || wf.status === "CANCELLED";
}

async function addChatMessage(conversationId: string | null, role: "assistant" | "error", content: string, workflowId?: string | null) {
  if (!conversationId) return;
  const db = await getDb();
  await db.insert(schema.chatMessages).values({ conversationId, role, content, workflowId: workflowId ?? null });
  await db.update(schema.conversations).set({ updatedAt: new Date() }).where(eq(schema.conversations.id, conversationId));
}

async function failWorkflow(workflowId: string, error: string) {
  const db = await getDb();
  const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, workflowId));
  if (!wf || wf.status === "CANCELLED") return;
  await db.update(schema.workflows).set({ status: "FAILED", error, finishedAt: new Date() }).where(eq(schema.workflows.id, workflowId));
  await logActivity({ level: "error", action: "Workflow failed", detail: error, workflowId });
  await addChatMessage(wf.conversationId, "error", error, workflowId);
  if (wf.meta.videoProjectId) await db.update(schema.videoProjects).set({ status: "failed", error }).where(eq(schema.videoProjects.id, wf.meta.videoProjectId));
}

/** Asks the Commander for a plan. Returns false if it answered directly instead. */
async function planWorkflow(workflow: WorkflowRow, signal: AbortSignal): Promise<boolean> {
  const db = await getDb();
  const limits = await getLimits();
  const commander = await getAgent(COMMANDER_ID);
  const agents = (await db.select().from(schema.agents).where(eq(schema.agents.enabled, true))).filter((a) => !a.isCommander);
  const system = [commander.systemPrompt, companyRules(), await workspaceStrategyText(), plannerPrompt(agents, limits.maxTasksPerWorkflow)].filter(Boolean).join("\n\n");
  const history = await conversationHistory(workflow.conversationId);
  const messages: Parameters<typeof meteredChat>[0]["messages"] = [...history, { role: "user", content: workflow.objective }];
  const meta = { agentId: COMMANDER_ID, workflowId: workflow.id, purpose: "planning" };

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await meteredChat({ system, messages, temperature: 0.2, signal }, meta);
    try {
      const plan = planSchema.parse(extractJson(res.text));
      if (plan.mode === "answer") {
        await addChatMessage(workflow.conversationId, "assistant", plan.reply);
        await db.delete(schema.workflows).where(eq(schema.workflows.id, workflow.id));
        return false;
      }
      validatePlanTasks(plan.tasks, agents.map((a) => a.id), limits.maxTasksPerWorkflow);
      let campaignId = workflow.campaignId;
      if (plan.create_campaign && !campaignId) {
        const [campaign] = await db.insert(schema.campaigns).values(plan.create_campaign).returning();
        campaignId = campaign.id;
        await logActivity({ action: "Campaign created by Commander", detail: campaign.name, actor: COMMANDER_ID, workflowId: workflow.id });
      }
      await db.update(schema.workflows).set({ title: plan.title, campaignId }).where(eq(schema.workflows.id, workflow.id));
      await insertTasks(workflow.id, plan.tasks);
      await logActivity({ action: "Commander created the plan", detail: `${plan.tasks.length} tasks`, actor: COMMANDER_ID, workflowId: workflow.id });
      return true;
    } catch (err) {
      if (attempt === 1) throw new Error(`The Commander could not produce a valid plan: ${describeError(err).slice(0, 300)}`);
      messages.push({ role: "assistant", content: res.text });
      messages.push({ role: "user", content: `That plan was invalid: ${describeError(err).slice(0, 400)}\nReturn the corrected JSON only.` });
    }
  }
  return false;
}

async function conversationHistory(conversationId: string | null) {
  if (!conversationId) return [];
  const db = await getDb();
  const rows = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.conversationId, conversationId)).orderBy(asc(schema.chatMessages.createdAt));
  // The newest user message is sent separately, and old messages are left out to save usage.
  return rows
    .slice(0, -1)
    .slice(-8)
    .filter((m) => m.role !== "error")
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content.slice(0, 2000) }));
}

async function runWorkflow(workflowId: string, signal: AbortSignal) {
  const db = await getDb();
  const limits = await getLimits();
  const [workflow] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, workflowId));
  if (!workflow || workflow.status === "CANCELLED") return;
  await db.update(schema.workflows).set({ status: "RUNNING", startedAt: workflow.startedAt ?? new Date(), error: null, finishedAt: null }).where(eq(schema.workflows.id, workflowId));

  const existing = await db.select({ id: schema.tasks.id }).from(schema.tasks).where(eq(schema.tasks.workflowId, workflowId));
  if (!existing.length) {
    const hasWork = await planWorkflow(workflow, signal);
    if (!hasWork) return;
  }

  // Scheduler: starts each task once everything it depends on has completed.
  const active = new Map<string, Promise<void>>();
  for (;;) {
    if (await isCancelled(workflowId)) break;
    const tasks = await db.select().from(schema.tasks).where(and(eq(schema.tasks.workflowId, workflowId), eq(schema.tasks.kind, "step"))).orderBy(asc(schema.tasks.position));
    const deps = await db.select().from(schema.taskDependencies).where(inArray(schema.taskDependencies.taskId, tasks.map((t) => t.id)));
    const statusById = new Map(tasks.map((t) => [t.id, t.status]));
    const ready = tasks.filter(
      (t) => t.status === "PENDING" && !active.has(t.id) && deps.filter((d) => d.taskId === t.id).every((d) => statusById.get(d.dependsOnTaskId) === "COMPLETED"),
    );
    for (const task of ready.slice(0, Math.max(0, limits.maxConcurrentTasks - active.size))) {
      active.set(task.id, executeTask(task, signal).finally(() => active.delete(task.id)));
    }
    if (active.size) {
      await Promise.race(active.values());
      continue;
    }
    if (tasks.every((t) => t.status === "COMPLETED")) {
      await finishWorkflow(workflowId, signal);
      return;
    }
    const failed = tasks.filter((t) => t.status === "FAILED");
    await failWorkflow(workflowId, failed.length ? `${failed.length} task(s) failed: ${failed[0].error ?? failed[0].title}` : "The remaining tasks cannot run because a required task did not complete.");
    return;
  }
  await Promise.allSettled(active.values());
}

async function handoffContext(task: TaskRow) {
  const db = await getDb();
  const deps = await db.select().from(schema.taskDependencies).where(eq(schema.taskDependencies.taskId, task.id));
  if (!deps.length) return { text: "", sources: [] as { agentId: string; title: string; summary: string }[] };
  const rows = await db.select().from(schema.tasks).where(inArray(schema.tasks.id, deps.map((d) => d.dependsOnTaskId)));
  const sources = rows.map((r) => ({ agentId: r.agentId, title: r.title, summary: (r.output as AgentOutput | null)?.summary ?? "" }));
  const text = rows
    .map((r) => {
      const out = r.output as AgentOutput | null;
      const deliverables = out?.deliverables?.length ? `\nDeliverables:\n${out.deliverables.map((d) => `### ${d.title}\n${d.body}`).join("\n\n")}` : "";
      const assumptions = out?.evidence?.filter((e) => e.status === "assumption").map((e) => `- ${e.claim}`).join("\n");
      return `## From ${r.agentId}: ${r.title}\n${out?.body_markdown ?? ""}${deliverables}${assumptions ? `\nUnverified assumptions, do not present these as facts:\n${assumptions}` : ""}`.slice(0, 9000);
    })
    .join("\n\n");
  return { text, sources };
}

function makeRequestInfo(task: TaskRow, signal: AbortSignal) {
  return async (toAgentId: string, question: string) => {
    const db = await getDb();
    const limits = await getLimits();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.workflowId, task.workflowId), eq(schema.tasks.kind, "info_request")));
    if (Number(count) >= limits.maxInfoRequests) return "The limit for agent questions in this workflow was reached. Continue with what you have and label any gaps as assumptions.";
    if (toAgentId === task.agentId) return "You cannot ask yourself.";
    const target = await getAgent(toAgentId).catch(() => null);
    if (!target || !target.enabled || target.isCommander) return `"${toAgentId}" is not an available agent.`;

    const [child] = await db
      .insert(schema.tasks)
      .values({ workflowId: task.workflowId, parentTaskId: task.id, key: `ask-${task.key}-${Number(count) + 1}`, agentId: toAgentId, title: `Answer question from ${task.agentId}`, instructions: question, kind: "info_request", status: "RUNNING", position: task.position, startedAt: new Date(), attempts: 1 })
      .returning();
    await sendMessage({ workflowId: task.workflowId, taskId: child.id, from: task.agentId, to: toAgentId, type: "INFO_REQUEST", subject: question.slice(0, 120), body: question });
    try {
      // No requestInfo here: the agent answering cannot ask further agents, which prevents recursive loops.
      const result = await runAgent({ agent: target, mode: "task", messages: [{ role: "user", content: `Another specialist (${task.agentId}) needs this answered briefly:\n${question}` }], retrievalQuery: question, workflowId: task.workflowId, taskId: child.id, signal });
      const answer = `${result.output!.summary}\n\n${result.output!.body_markdown}`.trim();
      await db.update(schema.tasks).set({ status: "COMPLETED", output: result.output, tokensUsed: result.tokens, finishedAt: new Date() }).where(eq(schema.tasks.id, child.id));
      await sendMessage({ workflowId: task.workflowId, taskId: child.id, from: toAgentId, to: task.agentId, type: "INFO_RESPONSE", subject: `Answer: ${question.slice(0, 100)}`, body: answer });
      return answer.slice(0, 8000);
    } catch (err) {
      await db.update(schema.tasks).set({ status: "FAILED", error: describeError(err), finishedAt: new Date() }).where(eq(schema.tasks.id, child.id));
      await sendMessage({ workflowId: task.workflowId, taskId: child.id, from: toAgentId, to: task.agentId, type: "ERROR", subject: "Could not answer", body: describeError(err) });
      if (signal.aborted) throw err;
      return `${toAgentId} could not answer. Continue and label this gap as an assumption.`;
    }
  };
}

function formatOutputForPrompt(output: AgentOutput) {
  return JSON.stringify({ summary: output.summary, body_markdown: output.body_markdown, deliverables: output.deliverables }).slice(0, 12000);
}

async function executeTask(initial: TaskRow, workflowSignal: AbortSignal) {
  const db = await getDb();
  const limits = await getLimits();
  let task = initial;
  const agent = await getAgent(task.agentId);
  const workflowId = task.workflowId;
  const setTask = async (fields: Partial<typeof schema.tasks.$inferInsert>) => {
    const [row] = await db.update(schema.tasks).set(fields).where(eq(schema.tasks.id, task.id)).returning();
    task = row;
  };

  const { text: handoff, sources } = await handoffContext(task);
  await setTask({ status: "RUNNING", startedAt: new Date(), error: null, finishedAt: null });
  await sendMessage({ workflowId, taskId: task.id, from: COMMANDER_ID, to: task.agentId, type: "TASK_ASSIGNED", subject: task.title, body: task.instructions });
  for (const s of sources) await sendMessage({ workflowId, taskId: task.id, from: s.agentId, to: task.agentId, type: "HANDOFF", subject: `Handoff: ${s.title}`, body: s.summary });
  await logActivity({ action: "Task started", detail: task.title, actor: task.agentId, workflowId, taskId: task.id });

  const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, workflowId));
  const baseMessage = `Workflow objective: ${wf.objective}\n\nYour task: ${task.title}\n${task.instructions}${handoff ? `\n\nResults handed to you by other agents:\n${handoff}` : ""}`;
  const retrievalQuery = `${wf.objective} ${task.title} ${task.instructions}`;

  try {
    let revisionNote = "";
    let previous: AgentOutput | null = null;
    for (;;) {
      if (workflowSignal.aborted) return;
      let output: AgentOutput | null = null;
      for (let attempt = 1; !output; attempt++) {
        await setTask({ attempts: task.attempts + 1, status: "RUNNING" });
        const signal = AbortSignal.any([workflowSignal, AbortSignal.timeout(limits.taskTimeoutSec * 1000)]);
        try {
          const content = previous
            ? `${baseMessage}\n\nYour previous version:\n${formatOutputForPrompt(previous)}\n\nRevision requested by the reviewer:\n${revisionNote}\nReturn the complete corrected result.`
            : baseMessage;
          const result = await runAgent({ agent, mode: "task", messages: [{ role: "user", content }], retrievalQuery, workflowId, taskId: task.id, signal, requestInfo: makeRequestInfo(task, workflowSignal) });
          output = result.output;
          await setTask({ tokensUsed: task.tokensUsed + result.tokens });
        } catch (err) {
          const canRetry = (err instanceof LlmError && err.retriable) || err instanceof InvalidOutputError;
          if (!canRetry || attempt >= MAX_AUTO_ATTEMPTS || workflowSignal.aborted) throw err;
          await logActivity({ level: "warn", action: "Retrying task", detail: describeError(err), actor: task.agentId, workflowId, taskId: task.id });
        }
      }
      await setTask({ output });

      if (task.reviewRequired && limits.automaticReview) {
        await setTask({ status: "REVIEW" });
        await sendMessage({ workflowId, taskId: task.id, from: task.agentId, to: COMMANDER_ID, type: "REVIEW_REQUEST", subject: `Review: ${task.title}`, body: output.summary });
        const review = await reviewOutput(task, output, wf.objective, workflowSignal);
        if (!review.approved && task.revisionCount < limits.maxRevisions) {
          revisionNote = review.instructions;
          previous = output;
          await setTask({ revisionCount: task.revisionCount + 1, reviewNotes: review.instructions });
          await sendMessage({ workflowId, taskId: task.id, from: COMMANDER_ID, to: task.agentId, type: "REVISION_REQUEST", subject: `Revise: ${task.title}`, body: review.instructions });
          continue;
        }
        await setTask({ reviewNotes: review.approved ? "Approved by the Commander's automatic review." : `Issues remain after the revision limit: ${review.instructions}` });
      }
      break;
    }

    await saveTaskResource(task, agent, wf);
    await setTask({ status: "COMPLETED", finishedAt: new Date() });
    await sendMessage({ workflowId, taskId: task.id, from: task.agentId, to: COMMANDER_ID, type: "TASK_RESULT", subject: `Completed: ${task.title}`, body: (task.output as AgentOutput).summary });
    await logActivity({ action: "Task completed", detail: task.title, actor: task.agentId, workflowId, taskId: task.id });
  } catch (err) {
    if (await isCancelled(workflowId)) return;
    const message = describeError(err);
    await setTask({ status: "FAILED", error: message, finishedAt: new Date() });
    await sendMessage({ workflowId, taskId: task.id, from: task.agentId, to: COMMANDER_ID, type: "ERROR", subject: `Failed: ${task.title}`, body: message });
    await logActivity({ level: "error", action: "Task failed", detail: message, actor: task.agentId, workflowId, taskId: task.id });
  }
}

const reviewSchema = z.object({ approved: z.boolean(), issues: z.array(z.string()).default([]), revision_instructions: z.string().default("") });

async function reviewOutput(task: TaskRow, output: AgentOutput, objective: string, signal: AbortSignal) {
  const commander = await getAgent(COMMANDER_ID);
  const system = `${commander.systemPrompt}\n\n${companyRules()}\n\nReview a specialist's work. Reject it only for a real problem: wrong for the objective, invented facts or proof presented as fact, off-brand claims, or missing requested parts. Return only JSON: {"approved":true|false,"issues":["..."],"revision_instructions":"specific fixes"}`;
  const res = await meteredChat(
    { system, messages: [{ role: "user", content: `Objective: ${objective}\nTask: ${task.title}\n${task.instructions}\n\nWork to review:\n${formatOutputForPrompt(output)}` }], temperature: 0, signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]) },
    { agentId: COMMANDER_ID, workflowId: task.workflowId, purpose: "review" },
  );
  try {
    const review = reviewSchema.parse(extractJson(res.text));
    return { approved: review.approved, instructions: review.revision_instructions || review.issues.join("\n") };
  } catch {
    await logActivity({ level: "warn", action: "Review response was unreadable", detail: "The task continued without an automatic review result.", actor: COMMANDER_ID, workflowId: task.workflowId, taskId: task.id });
    return { approved: true, instructions: "" };
  }
}

/** Results go into the shared library so that future work can find them, with an honest trust label. */
async function saveTaskResource(task: TaskRow, agent: AgentRow, wf: WorkflowRow) {
  const output = task.output as AgentOutput;
  const text = [output.summary, output.body_markdown, ...output.deliverables.map((d) => `## ${d.title}\n${d.body}`)].filter(Boolean).join("\n\n");
  const category = { research: "market", analytics: "analytics", strategy: "campaign", campaign: "campaign", distribution: "campaign" }[agent.id] ?? "content";
  const hasWebEvidence = output.evidence.some((e) => e.status === "external_source" && e.source?.startsWith("http"));
  const trustLevel = agent.id === "research" ? (hasWebEvidence ? "external_research" : "unverified_assumption") : "ai_draft";
  await createTextResource({ title: `${task.title} (${wf.title})`.slice(0, 200), description: output.summary.slice(0, 500), category, trustLevel, text, createdBy: agent.id, campaignId: wf.campaignId, workflowId: wf.id });
}

const consolidationSchema = z.object({
  summary: z.string().min(1),
  final_markdown: z.string().min(1),
  conflicts: z.array(z.string()).default([]),
  next_actions: z.array(z.string()).default([]),
});

async function finishWorkflow(workflowId: string, signal: AbortSignal) {
  const db = await getDb();
  const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, workflowId));
  const tasks = await db.select().from(schema.tasks).where(and(eq(schema.tasks.workflowId, workflowId), eq(schema.tasks.kind, "step"))).orderBy(asc(schema.tasks.position));

  let summary: string;
  let finalOutput: string;
  let conflicts: string[] = [];

  if (tasks.length === 1) {
    // One agent has nothing to merge, so no additional AI call is made.
    const out = tasks[0].output as AgentOutput;
    summary = out.summary;
    finalOutput = out.body_markdown || out.deliverables.map((d) => `## ${d.title}\n\n${d.body}`).join("\n\n");
  } else {
    const commander = await getAgent(COMMANDER_ID);
    const system = `${commander.systemPrompt}\n\n${companyRules()}\n\nConsolidate your team's results into one organized deliverable. Keep concrete copy and plans. Identify conflicting recommendations and state which one you chose and why. Keep unverified assumptions labeled as assumptions. Do not claim anything was published or rendered. Return only JSON: {"summary":"2-3 sentences","final_markdown":"the complete organized package in Markdown","conflicts":["..."],"next_actions":["..."]}`;
    const material = tasks
      .map((t) => {
        const out = t.output as AgentOutput;
        return `## ${t.title} (${t.agentId})\n${out.body_markdown}\n${out.deliverables.map((d) => `### ${d.title}\n${d.body}`).join("\n\n")}\nOpen questions: ${out.open_questions.join("; ") || "none"}`.slice(0, 7000);
      })
      .join("\n\n");
    const messages: Parameters<typeof meteredChat>[0]["messages"] = [{ role: "user", content: `Objective: ${wf.objective}\n\nTeam results:\n${material}` }];
    const request = { system, messages, signal };
    const meta = { agentId: COMMANDER_ID, workflowId, purpose: "consolidation" };
    const first = await continueIfCutOff(await meteredChat(request, meta), request, meta);
    let parsed: z.infer<typeof consolidationSchema>;
    try {
      parsed = consolidationSchema.parse(extractJson(first.text));
    } catch {
      // All the specialists' work is already paid for, so readable text is kept rather than failing here.
      const readable = first.text.trim();
      if (readable.length < 200) throw new Error("The Commander could not consolidate the results. Retry to try again.");
      await logActivity({ level: "warn", action: "Saved the consolidated package as plain text", workflowId });
      parsed = { summary: readable.slice(0, 240), final_markdown: readable, conflicts: [], next_actions: [] };
    }
    summary = parsed.summary;
    conflicts = parsed.conflicts;
    finalOutput = parsed.final_markdown + (parsed.next_actions.length ? `\n\n## Next actions\n${parsed.next_actions.map((a) => `- ${a}`).join("\n")}` : "");
    await sendMessage({ workflowId, from: COMMANDER_ID, to: "user", type: "CONSOLIDATED", subject: wf.title, body: summary });
  }

  if (await isCancelled(workflowId)) return;
  await saveWorkflowDeliverables(wf, tasks);
  await db.update(schema.workflows).set({ status: "COMPLETED", finalSummary: summary, finalOutput, conflicts, finishedAt: new Date(), error: null }).where(eq(schema.workflows.id, workflowId));
  await logActivity({ action: "Workflow completed", detail: wf.title, workflowId });
  await addChatMessage(wf.conversationId, "assistant", finalOutput, workflowId);
}

export async function cancelWorkflow(workflowId: string) {
  const db = await getDb();
  const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, workflowId));
  if (!wf) return null;
  if (["COMPLETED", "CANCELLED"].includes(wf.status)) return wf;
  await db.update(schema.workflows).set({ status: "CANCELLED", finishedAt: new Date() }).where(eq(schema.workflows.id, workflowId));
  await db
    .update(schema.tasks)
    .set({ status: "CANCELLED", finishedAt: new Date() })
    .where(and(eq(schema.tasks.workflowId, workflowId), inArray(schema.tasks.status, ["PENDING", "RUNNING", "REVIEW"])));
  running.get(workflowId)?.controller.abort();
  if (wf.meta.videoProjectId) await db.update(schema.videoProjects).set({ status: "failed", error: "Cancelled." }).where(eq(schema.videoProjects.id, wf.meta.videoProjectId));
  await logActivity({ action: "Workflow cancelled", detail: wf.title, actor: "user", workflowId });
  return wf;
}

/** Controlled retry: only failed or cancelled tasks run again. Completed work is kept and reused. */
export async function retryWorkflow(workflowId: string) {
  const config = await getLlmConfig();
  if (config.problem) throw new LlmError("NOT_CONFIGURED", config.problem);
  const db = await getDb();
  const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, workflowId));
  if (!wf) return null;
  if (running.has(workflowId) || !["FAILED", "CANCELLED"].includes(wf.status)) return wf;
  await db
    .update(schema.tasks)
    .set({ status: "PENDING", error: null, attempts: 0, finishedAt: null, startedAt: null })
    .where(and(eq(schema.tasks.workflowId, workflowId), eq(schema.tasks.kind, "step"), inArray(schema.tasks.status, ["FAILED", "CANCELLED", "RUNNING", "REVIEW"])));
  await db.update(schema.workflows).set({ status: "PENDING", error: null, finishedAt: null, meta: { ...wf.meta, budgetBase: wf.tokensUsed } }).where(eq(schema.workflows.id, workflowId));
  await logActivity({ action: "Retry started", detail: wf.title, actor: "user", workflowId });
  launch(workflowId);
  return wf;
}
