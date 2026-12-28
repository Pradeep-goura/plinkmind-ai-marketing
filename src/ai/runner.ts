// The reusable agent framework: every agent runs through here with its own configuration.
import { eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { logActivity } from "@/lib/activity";
import { getLimits, getLlmConfig } from "@/lib/settings";
import { retrieveContext } from "@/services/resources";
import { chat, LlmError, type ChatMessage, type ChatRequest, type ChatResponse } from "./llm";
import { OUTPUT_CONTRACT, parseAgentOutput, salvageOutput, VIDEO_PLAN_CONTRACT, type AgentOutput } from "./output";
import { BRAND_PLAYBOOK, DESIGN_PLAYBOOK, XR_CREATIVE_PLAYBOOK } from "./playbook";
import { skillText } from "./skills";
import { currentWorkspace } from "@/workspace/context";
import { workspaceStyleText } from "@/instagram/guide";
import { workspaceStrategyText } from "@/cmo/strategy";
import { runTool, toolsForAgent, type ToolContext } from "./tools";

export type AgentRow = typeof schema.agents.$inferSelect;

const PLINKMIND_LINE = "Company: Plinkmind (https://plinkmind.tech/), an Indian AVGC-XR, digital-twin and spatial-computing company. Positioning: Building Realities in AR and VR. Identity: We are XR Optimizers.";
const OTHER_LINE = "Company: the one this workspace markets. Learn its facts from the shared library and the brand profile; never guess them.";
const RULES = `Rules for all work:
- Marketing only. Sales negotiation, deal closing and pipeline management are out of scope.
- Never invent customers, testimonials, statistics, rankings, results or product capabilities. Label anything unconfirmed as an assumption.
- Never claim something was published, generated, sent or measured unless a tool result shows it.
- Respect platform rules, privacy, consent and copyright. No spam or fake engagement.`;

/** The owner's company line and the rules for all work. Kept for the owner's workspace; see companyRules(). */
export const COMPANY_RULES = `${PLINKMIND_LINE}\n${RULES}`;

/** The company line and the rules for all work. Plinkmind is named only in the owner's workspace. */
export const companyRules = () => `${currentWorkspace().owner ? PLINKMIND_LINE : OTHER_LINE}\n${RULES}`;

type CallMeta = { agentId?: string; workflowId?: string | null; purpose: string };

/** Every AI call goes through here so that spending limits and usage records are always applied. */
export async function meteredChat(req: ChatRequest, meta: CallMeta): Promise<ChatResponse & { totalTokens: number }> {
  const db = await getDb();
  const limits = await getLimits();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [{ used }] = await db
    .select({ used: sql<number>`coalesce(sum(${schema.usageLog.inputTokens} + ${schema.usageLog.outputTokens}), 0)::int` })
    .from(schema.usageLog)
    .where(gte(schema.usageLog.createdAt, startOfDay));
  if (Number(used) >= limits.dailyTokenLimit) {
    throw new LlmError("LIMIT", `The daily AI usage limit (${limits.dailyTokenLimit.toLocaleString()} tokens) was reached. Raise it in Settings or continue tomorrow.`);
  }
  if (meta.workflowId) {
    const [wf] = await db.select({ tokensUsed: schema.workflows.tokensUsed, meta: schema.workflows.meta }).from(schema.workflows).where(eq(schema.workflows.id, meta.workflowId));
    // A retry gets a fresh allowance. Earlier usage stays in the total that is shown.
    if (wf && wf.tokensUsed - (wf.meta.budgetBase ?? 0) >= limits.tokenBudgetPerWorkflow) {
      throw new LlmError("LIMIT", `This workflow reached its usage limit of ${limits.tokenBudgetPerWorkflow.toLocaleString()} tokens. Raise it in Settings, then retry.`);
    }
  }
  const res = await chat({ ...req, maxTokens: req.maxTokens ?? limits.maxOutputTokens });
  const totalTokens = res.inputTokens + res.outputTokens;
  await db.insert(schema.usageLog).values({
    provider: res.provider,
    model: res.model,
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    agentId: meta.agentId ?? null,
    workflowId: meta.workflowId ?? null,
    purpose: meta.purpose,
  });
  if (meta.workflowId) {
    await db.update(schema.workflows).set({ tokensUsed: sql`${schema.workflows.tokensUsed} + ${totalTokens}` }).where(eq(schema.workflows.id, meta.workflowId));
  }
  return { ...res, totalTokens };
}

const MAX_CONTINUATIONS = 2;

/** If a response hit the length limit, asks the model to carry on from where it stopped. */
export async function continueIfCutOff(first: { text: string; truncated: boolean; totalTokens: number }, req: ChatRequest, meta: CallMeta) {
  let text = first.text;
  let truncated = first.truncated;
  let tokens = first.totalTokens;
  for (let i = 0; truncated && text && i < MAX_CONTINUATIONS; i++) {
    const next = await meteredChat(
      {
        ...req,
        tools: undefined,
        messages: [...req.messages, { role: "assistant", content: text }, { role: "user", content: "Your response was cut off by the length limit. Continue from the exact next character. Do not repeat anything, and do not add any comment or code fence." }],
      },
      { ...meta, purpose: "continuation" },
    );
    text += next.text;
    truncated = next.truncated;
    tokens += next.totalTokens;
  }
  return { text, truncated, tokens };
}

type RunOptions = {
  agent: AgentRow;
  mode: "task" | "chat";
  messages: ChatMessage[];
  /** Text used to find relevant library resources. */
  retrievalQuery: string;
  workflowId?: string | null;
  taskId?: string | null;
  signal?: AbortSignal;
  requestInfo?: ToolContext["requestInfo"];
};

export type RunResult = { text: string; output: AgentOutput | null; tokens: number; resourceIds: string[] };

export async function buildSystemPrompt(agent: AgentRow, mode: "task" | "chat", retrievalQuery: string, others: AgentRow[], canAskOthers: boolean) {
  const library = await retrieveContext(retrievalQuery, agent.resourceCategories);
  const owner = currentWorkspace().owner;
  // Plinkmind's XR creative direction is only for the owner's workspace.
  const parts = [agent.systemPrompt, companyRules(), BRAND_PLAYBOOK, DESIGN_PLAYBOOK, ...(owner ? [XR_CREATIVE_PLAYBOOK] : [])];
  const knowHow = skillText(retrievalQuery);
  if (knowHow) parts.push(knowHow);
  const strategy = await workspaceStrategyText();
  if (strategy) parts.push(strategy);
  const style = await workspaceStyleText();
  if (style) parts.push(style);
  if (library.text) parts.push(`Relevant items from the shared library (only these are confirmed to exist):\n${library.text}`);
  else parts.push("The shared library had no matching items for this request.");
  if (canAskOthers) parts.push(`Agents you can ask with request_info:\n${others.map((a) => `- ${a.id}: ${a.role}`).join("\n")}`);
  if (mode === "task") {
    parts.push(OUTPUT_CONTRACT);
    if (agent.id === "video") parts.push(VIDEO_PLAN_CONTRACT);
  } else {
    parts.push(`You are chatting directly with the person who runs ${owner ? "Plinkmind's" : "the company's"} marketing. Answer in clear Markdown. Follow the language they write in.`);
  }
  return { system: parts.join("\n\n"), resourceIds: library.ids };
}

export async function runAgent(opts: RunOptions): Promise<RunResult> {
  const { agent, mode, signal } = opts;
  const db = await getDb();
  const limits = await getLimits();
  const config = await getLlmConfig();
  const all = await db.select().from(schema.agents);
  const others = all.filter((a) => a.id !== agent.id && a.enabled && !a.isCommander);

  const ctx: ToolContext = { agentId: agent.id, categories: agent.resourceCategories, requestInfo: opts.requestInfo, usedResourceIds: new Set() };
  let tools = config.useTools ? await toolsForAgent(agent.tools, ctx) : [];
  const { system, resourceIds } = await buildSystemPrompt(agent, mode, opts.retrievalQuery, others, tools.some((t) => t.name === "request_info"));
  resourceIds.forEach((id) => ctx.usedResourceIds.add(id));

  const meta = { agentId: agent.id, workflowId: opts.workflowId, purpose: mode };
  const messages = [...opts.messages];
  let tokens = 0;
  let finalText = "";
  let cutOff = false;

  for (let iteration = 0; ; iteration++) {
    const allowTools = tools.length > 0 && iteration < limits.maxToolIterations;
    let res;
    try {
      res = await meteredChat({ system, messages, tools: allowTools ? tools : undefined, signal }, meta);
    } catch (err) {
      // Some models reject tool use. Continue with the library context already in the prompt.
      if (err instanceof LlmError && err.code === "BAD_REQUEST" && allowTools && /tool|function/i.test(err.message)) {
        await logActivity({ level: "warn", action: "Tools turned off for this run", detail: "The AI model rejected tool use.", actor: agent.id, workflowId: opts.workflowId, taskId: opts.taskId });
        tools = [];
        continue;
      }
      throw err;
    }
    tokens += res.totalTokens;
    if (!res.toolCalls.length || !allowTools) {
      const complete = await continueIfCutOff(res, { system, messages, signal }, meta);
      finalText = complete.text;
      cutOff = complete.truncated;
      tokens += complete.tokens - res.totalTokens;
      break;
    }
    messages.push({ role: "assistant", content: res.text, toolCalls: res.toolCalls });
    for (const call of res.toolCalls) {
      const result = await runTool(call.name, call.args, ctx, signal);
      await logActivity({ action: `Used ${call.name}`, detail: JSON.stringify(call.args).slice(0, 300), actor: agent.id, workflowId: opts.workflowId, taskId: opts.taskId });
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });
    }
    if (iteration + 1 >= limits.maxToolIterations) {
      messages.push({ role: "user", content: "You have used all your tool calls. Give your final answer now." });
    }
  }

  if (mode === "chat") return { text: finalText, output: null, tokens, resourceIds: [...ctx.usedResourceIds] };

  const finish = (output: AgentOutput, text: string): RunResult => {
    if (cutOff) output.open_questions.push("This response reached the length limit and may be incomplete. Check the end of it.");
    return { text, output, tokens, resourceIds: [...ctx.usedResourceIds] };
  };

  // Validate the structured output, and give the model one chance to repair it.
  let problem: string;
  try {
    return finish(parseAgentOutput(finalText), finalText);
  } catch (err) {
    problem = err instanceof Error ? err.message.slice(0, 400) : "Invalid output";
    await logActivity({ level: "warn", action: "Output failed validation, asking for a repair", detail: `${problem} (${finalText.length} characters received)`, actor: agent.id, workflowId: opts.workflowId, taskId: opts.taskId });
  }

  // The repair request carries only the broken text, not the whole task, so it uses far fewer tokens.
  const repairSystem = `${agent.systemPrompt}\n\n${OUTPUT_CONTRACT}${agent.id === "video" ? `\n\n${VIDEO_PLAN_CONTRACT}` : ""}`;
  const repairMessage = `Convert this response into the required JSON object. Keep all of its content.\nProblem found: ${problem}\n\nResponse:\n${finalText.slice(0, 40000) || "(The response was empty, so write the complete answer to the task again.)"}${finalText ? "" : `\n\nTask:\n${JSON.stringify(opts.messages.at(-1)).slice(0, 12000)}`}`;
  const repairRequest = { system: repairSystem, messages: [{ role: "user" as const, content: repairMessage }], signal };
  const repair = await meteredChat(repairRequest, { ...meta, purpose: "repair" });
  const repaired = await continueIfCutOff(repair, repairRequest, { ...meta, purpose: "repair" });
  tokens += repaired.tokens;
  try {
    return finish(parseAgentOutput(repaired.text), repaired.text);
  } catch (err) {
    const salvaged = agent.id === "video" ? null : salvageOutput(finalText) ?? salvageOutput(repaired.text);
    if (salvaged) {
      await logActivity({ level: "warn", action: "Saved the response as plain text", detail: "The agent did not return the expected format.", actor: agent.id, workflowId: opts.workflowId, taskId: opts.taskId });
      return finish(salvaged, finalText);
    }
    const reason = err instanceof Error ? err.message.slice(0, 200) : "invalid output";
    throw new InvalidOutputError(`${agent.name} did not return the required structured output, even after a repair request. ${finalText.length} characters received. Details: ${reason}`);
  }
}

export class InvalidOutputError extends Error {}
