// A free plan can refuse one big request (Groq: 8,000 tokens a minute). The backup takes it, or it is sent again smaller.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { background, fitRequest, OWNER_REST } from "@/ai/compact";
import { chat, mainResting, resetLlmFailover } from "@/ai/llm";
import { BRAND_PLAYBOOK, COPY_PLAYBOOK, DESIGN_PLAYBOOK, HOOK_PLAYBOOK, XR_CREATIVE_PLAYBOOK } from "@/ai/playbook";
import { getDb } from "@/db";
import { startStubLlm } from "./helpers/stub-llm.mjs";

type Body = { model: string; max_tokens: number; messages: { content: string }[] };
let main: Awaited<ReturnType<typeof startStubLlm>>;
let backup: Awaited<ReturnType<typeof startStubLlm>>;
const size = (b: Body) => Math.ceil(b.messages.reduce((n, m) => n + m.content.length, 0) / 4.4);
/** Answers like Groq: one request may not pass the plan's tokens per minute. */
const groq = (limit: number, text: string, countsOutput = false) => (b: Body) => {
  const requested = size(b) + (countsOutput ? b.max_tokens : 0);
  return requested > limit
    ? { httpStatus: 413, message: `Request too large for model \`openai/gpt-oss-120b\` in organization \`org_secret\` service tier \`on_demand\` on tokens per minute (TPM): Limit ${limit}, Requested ${requested}, please reduce your message size and try again.` }
    : { content: text };
};
const system = ["You are the Copywriter.", HOOK_PLAYBOOK, COPY_PLAYBOOK, BRAND_PLAYBOOK, DESIGN_PLAYBOOK, "Return only one JSON object."].join("\n");
const prompt = `Post: launch\n\n${XR_CREATIVE_PLAYBOOK}\n\n${background("Company files", "A long company file. ".repeat(900))}\n\nReturn JSON: {"caption"}`;
const req = { system, messages: [{ role: "user" as const, content: prompt }], maxTokens: 16000 };
const sent = (s: typeof main) => s.state.requests as unknown as Body[];

beforeAll(async () => {
  await getDb();
  main = await startStubLlm();
  backup = await startStubLlm();
  Object.assign(process.env, { LLM_PROVIDER: "custom", LLM_API_KEY: "stub-key", LLM_MODEL: "main-model", LLM_BASE_URL: main.url });
});
const useBackup = () => Object.assign(process.env, { LLM_BACKUP_PROVIDER: "custom", LLM_BACKUP_API_KEY: "stub-key", LLM_BACKUP_MODEL: "backup-model", LLM_BACKUP_BASE_URL: backup.url });
const noBackup = () => { for (const k of ["PROVIDER", "API_KEY", "MODEL", "BASE_URL"]) delete process.env[`LLM_BACKUP_${k}`]; };

beforeEach(() => {
  resetLlmFailover();
  noBackup();
  main.state.requests.length = 0;
  backup.state.requests.length = 0;
});
afterAll(async () => {
  noBackup();
  for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];
  await main.close();
  await backup.close();
});

describe("a request too big for the provider's plan", () => {
  it("goes to the backup in full, and the main provider keeps the smaller requests", async () => {
    useBackup();
    main.state.brain = groq(5000, "from main");
    backup.state.brain = () => ({ content: "from backup" });
    expect((await chat(req)).text).toBe("from backup");
    expect(sent(backup)[0].messages[0].content).toContain(DESIGN_PLAYBOOK);
    expect(mainResting()).toBe(false);
    expect((await chat({ system: "Hi", messages: [{ role: "user", content: "Hi" }] })).text).toBe("from main");
  });

  it("is sent again smaller when there is no backup, keeping the task itself", async () => {
    main.state.brain = groq(5000, "small enough");
    expect((await chat(req)).text).toBe("small enough");
    const last = sent(main).at(-1)!;
    expect(size(last)).toBeLessThanOrEqual(5000);
    expect(last.messages[0].content).toMatch(/^You are the Copywriter\.[\s\S]*Return only one JSON object\.$/);
    expect(last.messages[1].content).toMatch(/^Post: launch[\s\S]*Return JSON: \{"caption"\}$/);
  });

  it("asks for a shorter answer when the provider counts the answer too", async () => {
    main.state.brain = groq(8000, "fits", true);
    expect((await chat(req)).text).toBe("fits");
    expect(sent(main).at(-1)!.max_tokens).toBeGreaterThanOrEqual(1000);
  });

  it("is made smaller when both providers have small plans, whichever goes first", async () => {
    useBackup();
    main.state.brain = groq(5000, "from main");
    backup.state.brain = groq(4000, "from backup");
    expect((await chat(req)).text).toBe("from main");
    main.state.brain = () => ({ httpStatus: 429, message: "requests per day" });
    expect((await chat(req)).text).toBe("from backup");
    expect((await chat(req)).text).toBe("from backup");
  });

  it("says in plain words what to do when nothing helps", async () => {
    main.state.brain = groq(200, "never");
    const err = (await chat(req).catch((e) => e)) as Error;
    expect(err.message).toMatch(/too big for the AI provider's plan.*limit is 200.*backup AI provider/i);
    expect(err.message).not.toMatch(/org_secret|\{/);
  });

  it("keeps getting smaller when the provider counts a part of the answer, as Groq does", async () => {
    // The size it reported on 28 December: more than the request, less than the request and the longest answer.
    main.state.brain = (b: Body) => {
      const requested = size(b) + Math.min(b.max_tokens, 4000);
      return requested > 8000 ? { httpStatus: 413, message: `Request too large on tokens per minute (TPM): Limit 8000, Requested ${requested}` } : { content: "fits" };
    };
    expect((await chat(req)).text).toBe("fits");
    expect(sent(main).at(-1)!.messages[1].content).toMatch(/^Post: launch[\s\S]*Return JSON: \{"caption"\}$/);
  });

  it("names the used-up provider too, and waits for it instead of giving up", async () => {
    useBackup();
    main.state.brain = () => ({ httpStatus: 429, message: "requests per day" });
    backup.state.brain = groq(200, "never");
    for (let i = 0; i < 2; i++) await expect(chat(req)).rejects.toMatchObject({ code: "LIMIT", message: expect.stringMatching(/Main: .*daily free limit.*Backup: It takes at most 200 tokens/) });
  });

  it("leaves out the owner's strategy after the other background", () => {
    const text = `Task\n${background("Files", "x".repeat(400))}\n${background(OWNER_REST, "y".repeat(2000))}`;
    const out = fitRequest({ system: "S", messages: [{ role: "user", content: text }], maxTokens: 1000 }, { limit: 850, requested: 1600 })!;
    expect(out.messages[0].content).not.toContain("xxxx");
    expect(out.maxTokens).toBe(1000);
  });

  it("leaves out background only after shortening the guides, and never touches other text", () => {
    const small = { system: DESIGN_PLAYBOOK, messages: [{ role: "user" as const, content: `Task\n${background("Files", "x".repeat(400))}` }], maxTokens: 1000 };
    const light = fitRequest(small, { limit: 1300, requested: 1340 })!;
    expect(light.system).not.toBe(DESIGN_PLAYBOOK);
    expect(light.messages[0].content).toContain("xxxx");
    expect(fitRequest({ system: "No guides", messages: [{ role: "user", content: "Task" }], maxTokens: 1000 }, { limit: 100, requested: 900 })).toBeNull();
  });
});
