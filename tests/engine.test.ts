import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { cancelWorkflow, retryWorkflow, startWorkflow, waitForWorkflow } from "@/orchestrator/engine";
import { LlmError } from "@/ai/llm";
import { setSetting } from "@/lib/settings";
import { clearLlmEnv, defaultBrain, setupStub } from "./helpers/setup";

let stub: Awaited<ReturnType<typeof setupStub>>;
beforeAll(async () => {
  stub = await setupStub();
});
afterAll(async () => stub.close());
beforeEach(async () => {
  stub.state.brain = defaultBrain;
  stub.state.memo = {};
  stub.state.requests.length = 0;
  stub.state.delayMs = 0;
  await setSetting("limits", {});
});

async function run(objective: string, extra: Partial<Parameters<typeof startWorkflow>[0]> = {}) {
  const wf = await startWorkflow({ objective, source: "test", ...extra });
  await waitForWorkflow(wf.id);
  const db = await getDb();
  const [workflow] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, wf.id));
  const tasks = await db.select().from(schema.tasks).where(eq(schema.tasks.workflowId, wf.id)).orderBy(asc(schema.tasks.position));
  const messages = await db.select().from(schema.agentMessages).where(eq(schema.agentMessages.workflowId, wf.id)).orderBy(asc(schema.agentMessages.createdAt));
  return { workflow, tasks, messages };
}

describe("multi-agent workflow", () => {
  it("passes one agent's real output to the next and consolidates", async () => {
    const { workflow, tasks, messages } = await run("Create a campaign about WebAR for real estate");
    expect(workflow.status).toBe("COMPLETED");
    expect(tasks.map((t) => t.status)).toEqual(["COMPLETED", "COMPLETED", "COMPLETED"]);

    const research = tasks.find((t) => t.key === "research")!;
    const strategy = tasks.find((t) => t.key === "strategy")!;
    const researchMarker = /MARKER-research-\d+/.exec((research.output as { summary: string }).summary)![0];
    // The strategy agent's output proves that it received the research agent's generated marker.
    expect((strategy.output as { body_markdown: string }).body_markdown).toContain(`Received: ${researchMarker}`);

    const types = messages.map((m) => m.type);
    for (const type of ["TASK_ASSIGNED", "HANDOFF", "REVIEW_REQUEST", "TASK_RESULT", "CONSOLIDATED"]) expect(types).toContain(type);
    const handoff = messages.find((m) => m.type === "HANDOFF" && m.toAgentId === "strategy")!;
    expect(handoff.fromAgentId).toBe("research");
    expect(handoff.body).toContain(researchMarker);

    expect(workflow.finalOutput).toContain("Consolidated package");
    expect(workflow.tokensUsed).toBeGreaterThan(0);

    const db = await getDb();
    expect(workflow.campaignId).toBeTruthy();
    const items = await db.select().from(schema.contentItems).where(eq(schema.contentItems.workflowId, workflow.id));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ approvalStatus: "draft", publicationStatus: "unpublished", contentType: "social_post", campaignId: workflow.campaignId });

    const library = await db.select().from(schema.resources).where(eq(schema.resources.workflowId, workflow.id));
    expect(library.length).toBe(3);
    expect(library.find((r) => r.createdBy === "research")!.trustLevel).toBe("unverified_assumption");
  });

  it("answers simple questions without creating tasks", async () => {
    const db = await getDb();
    const [conv] = await db.insert(schema.conversations).values({ agentId: "commander", title: "t" }).returning();
    await db.insert(schema.chatMessages).values({ conversationId: conv.id, role: "user", content: "hello" });
    const wf = await startWorkflow({ objective: "hello", source: "test", conversationId: conv.id });
    await waitForWorkflow(wf.id);
    expect(await db.select().from(schema.workflows).where(eq(schema.workflows.id, wf.id))).toHaveLength(0);
    const msgs = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.conversationId, conv.id));
    expect(msgs.some((m) => m.role === "assistant" && m.content.includes("Hello from the Commander"))).toBe(true);
  });

  it("respects dependency order", async () => {
    stub.state.delayMs = 20;
    const { tasks } = await run("Plan something");
    const byKey = Object.fromEntries(tasks.map((t) => [t.key, t]));
    expect(byKey.strategy.startedAt!.getTime()).toBeGreaterThanOrEqual(byKey.research.finishedAt!.getTime());
    expect(byKey.social.startedAt!.getTime()).toBeGreaterThanOrEqual(byKey.strategy.finishedAt!.getTime());
  });

  it("sends work back when the reviewer rejects it, then stops at the revision limit", async () => {
    stub.state.brain = (req, memo) => {
      if (req.messages[0].content.includes("Review a specialist")) {
        memo.reviews = (memo.reviews ?? 0) + 1;
        return { content: JSON.stringify({ approved: memo.reviews > 1, issues: ["Too vague"], revision_instructions: "Make it specific" }) };
      }
      return defaultBrain(req, memo);
    };
    const { workflow, tasks, messages } = await run("Plan posts");
    expect(workflow.status).toBe("COMPLETED");
    const social = tasks.find((t) => t.key === "social")!;
    expect(social.revisionCount).toBe(1);
    expect(messages.filter((m) => m.type === "REVISION_REQUEST")).toHaveLength(1);
    const revisionCall = stub.state.requests.find((r) => r.messages.some((m: { content?: string }) => m.content?.includes("Make it specific")));
    expect(revisionCall).toBeTruthy();
  });

  it("repairs invalid JSON once", async () => {
    stub.state.brain = (req, memo) => {
      const sys = req.messages[0].content;
      if (sys.includes("Market Research specialist") && !memo.broken) {
        memo.broken = true;
        return { content: "This is not JSON" };
      }
      return defaultBrain(req, memo);
    };
    const { workflow } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
  });

  it("repairs an invalid plan once and fails clearly if it stays invalid", async () => {
    const badPlan = JSON.stringify({ mode: "workflow", title: "x", tasks: [{ key: "a", agent_id: "ghost", title: "a", instructions: "a" }] });
    stub.state.brain = (req, memo) => {
      if (req.messages[0].content.includes("Decide how to handle")) {
        memo.plans = (memo.plans ?? 0) + 1;
        return { content: badPlan };
      }
      return defaultBrain(req, memo);
    };
    const { workflow } = await run("Plan");
    expect(workflow.status).toBe("FAILED");
    expect(workflow.error).toMatch(/valid plan/);
    expect(stub.state.memo.plans).toBe(2);
  });
});

describe("failure, retry and cancellation", () => {
  it("records the failure, keeps later tasks waiting, then retries only what failed", async () => {
    stub.state.brain = (req, memo) => {
      if (req.messages[0].content.includes("Marketing Strategy specialist") && memo.fail !== false) return { httpStatus: 400, message: "model exploded" };
      return defaultBrain(req, memo);
    };
    const first = await run("Plan");
    expect(first.workflow.status).toBe("FAILED");
    expect(Object.fromEntries(first.tasks.map((t) => [t.key, t.status]))).toEqual({ research: "COMPLETED", strategy: "FAILED", social: "PENDING" });
    expect(first.tasks.find((t) => t.key === "strategy")!.error).toContain("model exploded");
    expect(first.messages.some((m) => m.type === "ERROR")).toBe(true);
    const researchOutput = first.tasks.find((t) => t.key === "research")!.output;

    stub.state.memo.fail = false;
    const researchCalls = () => stub.state.requests.filter((r) => r.messages[0].content.includes("Market Research specialist")).length;
    const before = researchCalls();
    await retryWorkflow(first.workflow.id);
    await waitForWorkflow(first.workflow.id);
    const db = await getDb();
    const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, first.workflow.id));
    expect(wf.status).toBe("COMPLETED");
    expect(researchCalls()).toBe(before); // Completed work is not paid for twice.
    const tasks = await db.select().from(schema.tasks).where(eq(schema.tasks.workflowId, wf.id));
    expect(tasks.find((t) => t.key === "research")!.output).toEqual(researchOutput);
  });

  it("automatically retries a temporary failure once", async () => {
    stub.state.brain = (req, memo) => {
      if (req.messages[0].content.includes("Market Research specialist") && (memo.badJson = (memo.badJson ?? 0) + 1) <= 2) return { content: "garbage" };
      return defaultBrain(req, memo);
    };
    const { workflow, tasks } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
    expect(tasks.find((t) => t.key === "research")!.attempts).toBe(2);
  });

  it("cancels running work and makes no further AI calls", async () => {
    stub.state.delayMs = 300;
    const wf = await startWorkflow({ objective: "Plan", source: "test" });
    await new Promise((r) => setTimeout(r, 500));
    await cancelWorkflow(wf.id);
    // Counted where calls leave the app. The stub can still receive one that left just before the cancel.
    const realFetch = globalThis.fetch;
    let sent = 0;
    globalThis.fetch = (input, init) => {
      if (!init?.signal?.aborted) sent++;
      return realFetch(input, init);
    };
    try {
      await waitForWorkflow(wf.id);
      await new Promise((r) => setTimeout(r, 500));
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(sent).toBe(0);
    const db = await getDb();
    const [row] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, wf.id));
    expect(row.status).toBe("CANCELLED");
    const tasks = await db.select().from(schema.tasks).where(eq(schema.tasks.workflowId, wf.id));
    expect(tasks.some((t) => t.status === "COMPLETED" && t.key === "social")).toBe(false);
    expect(tasks.every((t) => ["CANCELLED", "COMPLETED"].includes(t.status))).toBe(true);
  });

  it("stops a workflow at its token budget", async () => {
    await setSetting("limits", { tokenBudgetPerWorkflow: 200 });
    const { workflow, tasks } = await run("Plan");
    expect(workflow.status).toBe("FAILED");
    expect(tasks.find((t) => t.status === "FAILED")!.error).toMatch(/usage limit/);
    expect(stub.state.requests.length).toBeLessThanOrEqual(3);
  });

  it("stops at the daily limit", async () => {
    await setSetting("limits", { dailyTokenLimit: 1 });
    const { workflow } = await run("Plan");
    expect(workflow.status).toBe("FAILED");
    expect(workflow.error).toMatch(/daily AI usage limit/);
    expect(stub.state.requests.length).toBe(0);
  });
});

describe("long and untidy real responses", () => {
  it("asks the model to continue a cut-off response and joins the pieces", async () => {
    stub.state.brain = (req, memo) => {
      const last = req.messages.at(-1).content ?? "";
      if (req.messages[0].content.includes("Market Research specialist")) {
        if (last.includes("cut off")) return { content: 'second half of the report"}', finish_reason: "stop" };
        return { content: '{"summary":"s","body_markdown":"first half and ', finish_reason: "length" };
      }
      return defaultBrain(req, memo);
    };
    const { workflow, tasks } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
    const body = (tasks.find((t) => t.key === "research")!.output as { body_markdown: string }).body_markdown;
    expect(body).toBe("first half and second half of the report");
  });

  it("requests a generous output length", async () => {
    await run("Plan");
    expect(stub.state.requests.every((r) => r.max_tokens === 16000)).toBe(true);
  });

  it("repairs with only the broken text, so the task context is not paid for twice", async () => {
    const task = "UNIQUE-TASK-CONTEXT";
    stub.state.brain = (req, memo) => {
      const sys = req.messages[0].content;
      if (sys.includes("Market Research specialist") && !memo.broke) {
        memo.broke = true;
        return { content: "Not JSON at all" };
      }
      return defaultBrain(req, memo);
    };
    const { workflow } = await run(`Plan ${task}`);
    expect(workflow.status).toBe("COMPLETED");
    const repair = stub.state.requests.find((r) => r.messages.at(-1).content?.includes("Convert this response"));
    expect(repair.messages).toHaveLength(2);
    expect(repair.messages[1].content).not.toContain(task);
    expect(repair.tools).toBeUndefined();
  });

  it("keeps long readable text when the format never comes right, and flags it", async () => {
    const prose = "A long and readable research report. ".repeat(20);
    stub.state.brain = (req, memo) => (req.messages[0].content.includes("Market Research specialist") ? { content: prose } : defaultBrain(req, memo));
    const { workflow, tasks } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
    const out = tasks.find((t) => t.key === "research")!.output as { body_markdown: string; open_questions: string[] };
    expect(out.body_markdown).toContain("research report");
    expect(out.open_questions[0]).toMatch(/not in the expected format/);
  });

  it("does not fake a video plan from unusable text", async () => {
    const db = await getDb();
    const [project] = await db.insert(schema.videoProjects).values({ title: "V", brief: "b" }).returning();
    stub.state.brain = (req, memo) => (req.messages[0].content.includes("Video and Reels") ? { content: "Plain words about a video. ".repeat(30) } : defaultBrain(req, memo));
    const { workflow } = await run("Make a reel", { title: "V", meta: { videoProjectId: project.id }, tasks: [{ key: "v", agent_id: "video", title: "Plan", instructions: "Plan", depends_on: [], review: false }] });
    expect(workflow.status).toBe("FAILED");
    expect(workflow.error).toMatch(/structured output/);
    const [row] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, project.id));
    expect(row.status).toBe("failed");
    expect(row.plan).toBeNull();
  });

  it("gives a retry a fresh token allowance", async () => {
    await setSetting("limits", { tokenBudgetPerWorkflow: 200 });
    const first = await run("Plan");
    expect(first.workflow.status).toBe("FAILED");
    await setSetting("limits", { tokenBudgetPerWorkflow: 700 });
    await retryWorkflow(first.workflow.id);
    await waitForWorkflow(first.workflow.id);
    const db = await getDb();
    const [wf] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, first.workflow.id));
    expect(wf.status).toBe("COMPLETED");
    expect(wf.meta.budgetBase).toBeGreaterThan(0);
  });

  it("keeps the consolidated package when it is plain text", async () => {
    stub.state.brain = (req, memo) => (req.messages[0].content.includes("Consolidate your team") ? { content: "A readable final package. ".repeat(20) } : defaultBrain(req, memo));
    const { workflow } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
    expect(workflow.finalOutput).toContain("readable final package");
  });
});

describe("agent tools", () => {
  it("lets an agent ask another agent, without allowing recursion", async () => {
    stub.state.brain = (req, memo) => {
      const sys = req.messages[0].content;
      const hasToolResult = req.messages.some((m: { role: string }) => m.role === "tool");
      if (sys.includes("Marketing Strategy specialist") && !hasToolResult && !sys.includes("(none)")) {
        return { tool_calls: [{ id: "c1", type: "function", function: { name: "request_info", arguments: JSON.stringify({ agent_id: "analytics", question: "Which KPI matters?" }) } }] };
      }
      return defaultBrain(req, memo);
    };
    const { workflow, tasks, messages } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
    const child = tasks.find((t) => t.kind === "info_request")!;
    expect(child).toMatchObject({ agentId: "analytics", status: "COMPLETED" });
    expect(messages.find((m) => m.type === "INFO_REQUEST")).toMatchObject({ fromAgentId: "strategy", toAgentId: "analytics" });
    expect(messages.find((m) => m.type === "INFO_RESPONSE")).toMatchObject({ fromAgentId: "analytics", toAgentId: "strategy" });
    // The answering agent was not offered request_info.
    const childCall = stub.state.requests.find((r) => r.messages[0].content.includes("Marketing Analytics specialist"));
    expect((childCall.tools ?? []).map((t: { function: { name: string } }) => t.function.name)).not.toContain("request_info");
    // The asking agent received the answer.
    const followUp = stub.state.requests.find((r) => r.messages.some((m: { role: string }) => m.role === "tool"));
    expect(followUp.messages.find((m: { role: string }) => m.role === "tool").content).toContain("finished");
  });

  it("limits how many times agents can loop on tools", async () => {
    await setSetting("limits", { maxToolIterations: 2 });
    stub.state.brain = (req, memo) => {
      if (req.messages[0].content.includes("Market Research specialist") && req.tools?.length) {
        return { tool_calls: [{ id: `c${req.messages.length}`, type: "function", function: { name: "search_resources", arguments: JSON.stringify({ query: "xr" }) } }] };
      }
      return defaultBrain(req, memo);
    };
    const { workflow } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
    const researchCalls = stub.state.requests.filter((r) => r.messages[0].content.includes("Market Research specialist"));
    expect(researchCalls.length).toBe(3); // Two tool rounds, then one forced final answer.
  });

  it("retrieves real library content for agents", async () => {
    const { workflow } = await run("Plan");
    expect(workflow.status).toBe("COMPLETED");
    const researchCall = stub.state.requests.find((r) => r.messages[0].content.includes("Market Research specialist"));
    expect(researchCall.messages[0].content).toContain("Building Realities in AR and VR");
  });
});

describe("missing credentials", () => {
  it("gives a clear error and creates nothing", async () => {
    const saved = process.env.LLM_PROVIDER;
    await clearLlmEnv();
    const db = await getDb();
    const before = (await db.select().from(schema.workflows)).length;
    await expect(startWorkflow({ objective: "Plan", source: "test" })).rejects.toBeInstanceOf(LlmError);
    await expect(startWorkflow({ objective: "Plan", source: "test" })).rejects.toThrow(/No AI provider/);
    expect((await db.select().from(schema.workflows)).length).toBe(before);
    process.env.LLM_PROVIDER = saved;
    process.env.LLM_API_KEY = "stub-key";
    process.env.LLM_MODEL = "stub-model";
    process.env.LLM_BASE_URL = stub.url;
  });

  it("reports a rejected API key", async () => {
    process.env.LLM_API_KEY = "wrong-key";
    const { workflow } = await run("Plan");
    expect(workflow.status).toBe("FAILED");
    expect(workflow.error).toMatch(/rejected the API key/);
    process.env.LLM_API_KEY = "stub-key";
  });
});
