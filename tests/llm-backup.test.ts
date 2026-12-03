import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chat, MAIN_REST_MS, resetLlmFailover, testLlmConnection } from "@/ai/llm";
import { getDb } from "@/db";
import { getLlmConfig, LLM_PRESETS } from "@/lib/settings";
import { startStubLlm } from "./helpers/stub-llm.mjs";

let main: Awaited<ReturnType<typeof startStubLlm>>;
let backup: Awaited<ReturnType<typeof startStubLlm>>;
const ok = (text: string) => () => ({ content: text });
const req = { system: "You help.", messages: [{ role: "user" as const, content: "Hi" }], maxTokens: 50 };

beforeAll(async () => {
  await getDb();
  main = await startStubLlm();
  backup = await startStubLlm();
  Object.assign(process.env, {
    LLM_PROVIDER: "custom", LLM_API_KEY: "stub-key", LLM_MODEL: "main-model", LLM_BASE_URL: main.url,
    LLM_BACKUP_PROVIDER: "custom", LLM_BACKUP_API_KEY: "stub-key", LLM_BACKUP_MODEL: "backup-model", LLM_BACKUP_BASE_URL: backup.url,
  });
});

beforeEach(() => {
  resetLlmFailover();
  main.state.brain = ok("from main");
  backup.state.brain = ok("from backup");
});

afterAll(async () => {
  for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL", "LLM_BACKUP_PROVIDER", "LLM_BACKUP_API_KEY", "LLM_BACKUP_MODEL", "LLM_BACKUP_BASE_URL"]) delete process.env[k];
  await main.close();
  await backup.close();
});

describe("free providers", () => {
  it("offers Mistral and a current free Groq model", () => {
    expect(LLM_PRESETS.mistral).toMatchObject({ baseUrl: "https://api.mistral.ai/v1", needsKey: true });
    expect(LLM_PRESETS.groq.model).toBe("openai/gpt-oss-120b");
  });
});

describe("the backup AI provider", () => {
  it("reads its own settings", async () => {
    expect(await getLlmConfig("backup")).toMatchObject({ provider: "custom", model: "backup-model", baseUrl: backup.url, problem: null });
  });

  it("is not used while the main provider answers", async () => {
    const before = backup.state.requests.length;
    expect((await chat(req)).text).toBe("from main");
    expect(backup.state.requests.length).toBe(before);
  });

  it("takes over when the main one is busy, and gets the next requests first for a while", async () => {
    main.state.brain = () => ({ httpStatus: 503, message: "overloaded" });
    const started = Date.now();
    const res = await chat(req);
    expect(res.text).toBe("from backup");
    // One short retry on the main provider, not the long waits used without a backup.
    expect(Date.now() - started).toBeLessThan(10000);
    const mainCalls = main.state.requests.length;
    expect((await chat(req)).text).toBe("from backup");
    expect(main.state.requests.length).toBe(mainCalls);
    expect(MAIN_REST_MS).toBe(600000);
  }, 20000);

  it("also takes over when the main one's daily free limit is used up", async () => {
    main.state.brain = () => ({ httpStatus: 429, message: "Quota exceeded: requests per day" });
    expect((await chat(req)).text).toBe("from backup");
  });

  it("does not hide a wrong key: that error is shown, not passed to the backup", async () => {
    main.state.brain = () => ({ httpStatus: 401, message: "bad key" });
    await expect(chat(req)).rejects.toThrow(/rejected the API key/);
  });

  it("says so when both are down", async () => {
    main.state.brain = () => ({ httpStatus: 503, message: "down" });
    backup.state.brain = () => ({ httpStatus: 400, message: "model not found" });
    await expect(chat(req)).rejects.toThrow(/Both AI providers failed\. Main: .*server error \(503\).* Backup: .*rejected the request/);
  }, 20000);

  it("tests each provider on its own", async () => {
    main.state.brain = () => ({ httpStatus: 401, message: "bad key" });
    await expect(testLlmConnection("main")).rejects.toThrow(/rejected the API key/);
    expect(await testLlmConnection("backup")).toMatchObject({ ok: true, model: "backup-model" });
  });
});
