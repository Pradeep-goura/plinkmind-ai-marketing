// Checks the exact request format sent to each provider type, using a local HTTP server.
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chat, LlmError } from "@/ai/llm";
import type { LlmConfig } from "@/lib/settings";
import { generateAiImage } from "@/media/images";
import { getDb } from "@/db";

type Recorded = { url: string; headers: Record<string, unknown>; body: any };
const seen: Recorded[] = [];
let respond: (r: Recorded, res: import("node:http").ServerResponse) => void = () => {};
let base = "";
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const rec = { url: req.url!, headers: req.headers, body: raw ? JSON.parse(raw) : null };
    seen.push(rec);
    respond(rec, res);
  });
});

const json = (res: import("node:http").ServerResponse, data: unknown, status = 200, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(data));
};

const cfg = (provider: LlmConfig["provider"]): LlmConfig => ({ provider, model: "m1", baseUrl: base, apiKey: "k1", useTools: true, fromEnv: false, problem: null });

beforeAll(async () => {
  await getDb();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.close();
});

describe("OpenAI-compatible format", () => {
  it("sends tools and returns original tool calls unchanged", async () => {
    // Gemini attaches a signature to tool calls that must be sent back as-is.
    const rawCall = { id: "c1", type: "function", function: { name: "search_resources", arguments: '{"query":"xr"}' }, extra_content: { google: { thought_signature: "SIG" } } };
    respond = (_r, res) => json(res, { model: "m1", choices: [{ message: { content: null, tool_calls: [rawCall] } }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
    const tools = [{ name: "search_resources", description: "d", parameters: { type: "object", properties: {} } }];
    const first = await chat({ system: "S", messages: [{ role: "user", content: "hi" }], tools }, cfg("custom"));
    expect(first.toolCalls[0]).toMatchObject({ id: "c1", name: "search_resources", args: { query: "xr" } });
    const sent = seen.at(-1)!;
    expect(sent.url).toBe("/chat/completions");
    expect(sent.headers.authorization).toBe("Bearer k1");
    expect(sent.body.messages[0]).toEqual({ role: "system", content: "S" });
    expect(sent.body.tools[0].type).toBe("function");

    respond = (_r, res) => json(res, { choices: [{ message: { content: "done" } }] });
    const second = await chat({ system: "S", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "", toolCalls: first.toolCalls }, { role: "tool", toolCallId: "c1", name: "search_resources", content: "result" }] }, cfg("custom"));
    expect(second.text).toBe("done");
    const follow = seen.at(-1)!.body.messages;
    expect(follow[2].tool_calls[0].extra_content.google.thought_signature).toBe("SIG");
    expect(follow[3]).toMatchObject({ role: "tool", tool_call_id: "c1", content: "result" });
    expect(second.inputTokens).toBeGreaterThan(0); // Usage is estimated when the server omits it.
  });

  it("retries a rate limit, honoring the wait requested by the provider", async () => {
    let count = 0;
    respond = (_r, res) => (++count === 1 ? json(res, { error: "slow" }, 429, { "retry-after": "1" }) : json(res, { choices: [{ message: { content: "ok" } }] }));
    expect((await chat({ system: "S", messages: [{ role: "user", content: "x" }] }, cfg("custom"))).text).toBe("ok");
    expect(count).toBe(2);
  });

  it("maps failures to clear errors", async () => {
    respond = (_r, res) => json(res, { error: "x" }, 401);
    await expect(chat({ system: "S", messages: [{ role: "user", content: "x" }] }, cfg("custom"))).rejects.toThrow(/rejected the API key/);
    respond = (_r, res) => json(res, { error: "unknown model" }, 404);
    await expect(chat({ system: "S", messages: [{ role: "user", content: "x" }] }, cfg("custom"))).rejects.toThrow(/unknown model/);
    const offline = { ...cfg("custom"), baseUrl: "http://127.0.0.1:1" };
    await expect(chat({ system: "S", messages: [{ role: "user", content: "x" }] }, offline)).rejects.toMatchObject({ code: "NETWORK" });
    await expect(chat({ system: "S", messages: [] }, { ...cfg("groq"), problem: "Add your key" })).rejects.toBeInstanceOf(LlmError);
  });

  it("stops waiting and says so when the daily free limit is used up", async () => {
    respond = (_r, res) => json(res, { error: { message: "Quota exceeded: GenerateRequestsPerDayPerProjectPerModel-FreeTier" } }, 429);
    const before = seen.length;
    await expect(chat({ system: "S", messages: [{ role: "user", content: "x" }] }, cfg("custom"))).rejects.toThrow(/daily free limit/);
    expect(seen.length - before).toBe(1);
  });

  it("retries with a smaller request if a model limits output tokens", async () => {
    respond = (r, res) => (r.body.max_tokens > 4096 ? json(res, { error: "max_tokens must be less than 8192" }, 400) : json(res, { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    expect((await chat({ system: "S", messages: [{ role: "user", content: "x" }], maxTokens: 16000 }, cfg("custom"))).text).toBe("ok");
  });

  it("reports when a response was cut off", async () => {
    respond = (_r, res) => json(res, { choices: [{ message: { content: "partial" }, finish_reason: "length" }] });
    expect((await chat({ system: "S", messages: [{ role: "user", content: "x" }] }, cfg("custom"))).truncated).toBe(true);
    respond = (_r, res) => json(res, { content: [{ type: "text", text: "partial" }], stop_reason: "max_tokens", usage: { input_tokens: 1, output_tokens: 1 } });
    expect((await chat({ system: "S", messages: [{ role: "user", content: "x" }] }, cfg("anthropic"))).truncated).toBe(true);
  });

  it("reports cancellation", async () => {
    respond = () => {}; // Never answers.
    const controller = new AbortController();
    const pending = chat({ system: "S", messages: [{ role: "user", content: "x" }], signal: controller.signal }, cfg("custom"));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "CANCELLED" });
  });
});

describe("Anthropic format", () => {
  it("uses its own message format, including tool results", async () => {
    respond = (_r, res) => json(res, { model: "m1", content: [{ type: "text", text: "Thinking" }, { type: "tool_use", id: "t1", name: "read_resource", input: { id: "r" } }], usage: { input_tokens: 3, output_tokens: 4 } });
    const tools = [{ name: "read_resource", description: "d", parameters: { type: "object" } }];
    const first = await chat({ system: "S", messages: [{ role: "user", content: "hi" }], tools }, cfg("anthropic"));
    const sent = seen.at(-1)!;
    expect(sent.url).toBe("/v1/messages");
    expect(sent.headers["x-api-key"]).toBe("k1");
    expect(sent.headers["anthropic-version"]).toBeTruthy();
    expect(sent.body.system).toBe("S");
    expect(sent.body.tools[0].input_schema).toEqual({ type: "object" });
    expect(first).toMatchObject({ text: "Thinking", inputTokens: 3, outputTokens: 4 });
    expect(first.toolCalls[0]).toMatchObject({ id: "t1", name: "read_resource", args: { id: "r" } });

    respond = (_r, res) => json(res, { content: [{ type: "text", text: "done" }], usage: { input_tokens: 1, output_tokens: 1 } });
    await chat({ system: "S", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "Thinking", toolCalls: first.toolCalls }, { role: "tool", toolCallId: "t1", name: "read_resource", content: "text" }] }, cfg("anthropic"));
    const msgs = seen.at(-1)!.body.messages;
    expect(msgs[1].content[1]).toMatchObject({ type: "tool_use", id: "t1" });
    expect(msgs[2]).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "text" }] });
  });
});

describe("Image provider format", () => {
  it("saves image bytes only when the provider really returns an image", async () => {
    Object.assign(process.env, { IMAGE_PROVIDER: "openai-compatible", IMAGE_API_KEY: "k2", IMAGE_MODEL: "img", IMAGE_BASE_URL: base });
    respond = (_r, res) => json(res, { data: [{ b64_json: Buffer.from("PNGDATA").toString("base64") }] });
    const image = await generateAiImage("a prompt", 1080, 1920);
    expect(image.data.toString()).toBe("PNGDATA");
    const sent = seen.at(-1)!;
    expect(sent.url).toBe("/images/generations");
    expect(sent.body).toMatchObject({ model: "img", prompt: "a prompt", size: "1024x1536" });
    respond = (_r, res) => json(res, { data: [{}] });
    await expect(generateAiImage("a prompt", 1080, 1080)).rejects.toThrow(/without an image/);
    respond = (_r, res) => json(res, { error: "no credit" }, 402);
    await expect(generateAiImage("a prompt", 1080, 1080)).rejects.toThrow(/no credits left/);
    for (const k of ["IMAGE_PROVIDER", "IMAGE_API_KEY", "IMAGE_MODEL", "IMAGE_BASE_URL"]) delete process.env[k];
  });
});
