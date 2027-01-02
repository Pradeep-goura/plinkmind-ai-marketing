// One interface for every AI text provider. To add a provider, add a function here
// that takes a ChatRequest and returns a ChatResponse.
import { getLlmConfig, type LlmConfig } from "@/lib/settings";
import { currentWorkspace } from "@/workspace/context";
import { fitRequest } from "./compact";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id: string; name: string; args: Record<string, unknown>; raw?: unknown };

/** A picture sent along with a message, as base64. */
export type ChatImage = { mime: "image/jpeg" | "image/png"; data: string };

export type ChatMessage =
  | { role: "user"; content: string; images?: ChatImage[] }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export type ChatRequest = {
  system: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
};

export type ChatResponse = { text: string; toolCalls: ToolCall[]; inputTokens: number; outputTokens: number; model: string; truncated: boolean };

export type LlmErrorCode = "NOT_CONFIGURED" | "AUTH" | "RATE_LIMIT" | "BAD_REQUEST" | "SERVER" | "NETWORK" | "TIMEOUT" | "CANCELLED" | "LIMIT" | "TOO_LARGE";

export class LlmError extends Error {
  constructor(public code: LlmErrorCode, message: string) {
    super(message);
  }
  get retriable() {
    return ["RATE_LIMIT", "SERVER", "NETWORK", "TIMEOUT"].includes(this.code);
  }
}

/** One request is bigger than the provider's plan takes at once. Waiting does not help; a smaller request or another provider does. */
export class TooLargeError extends LlmError {
  constructor(public size: { limit: number; requested: number } | null) {
    super("TOO_LARGE", `This request is too big for the AI provider's plan${size ? ` (about ${size.requested.toLocaleString("en-US")} tokens, and the limit is ${size.limit.toLocaleString("en-US")})` : ""}. Add a backup AI provider with a bigger allowance in Settings, such as Google Gemini, or upgrade the plan.`);
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(abortError(signal));
    }, { once: true });
  });

function abortError(signal: AbortSignal) {
  const reason = signal.reason as { name?: string } | undefined;
  return reason?.name === "TimeoutError"
    ? new LlmError("TIMEOUT", "The AI provider took too long to respond.")
    : new LlmError("CANCELLED", "The request was cancelled.");
}

/** How long the provider asked us to wait, from its header or from Gemini's retryDelay field. */
export function requestedWaitMs(retryAfterHeader: string | null, body: string): number | null {
  const header = Number(retryAfterHeader);
  if (header > 0) return header * 1000;
  const delay = /retry.?delay"?\s*[:=]\s*"?(\d+(?:\.\d+)?)s/i.exec(body) ?? /try again in (\d+(?:\.\d+)?)s/i.exec(body);
  return delay ? Number(delay[1]) * 1000 : null;
}

/** Waits between tries. With a backup provider set, one short wait is enough: the backup takes over sooner. */
const LONG_WAITS = [5000, 20000, 45000];
const SHORT_WAITS = [3000];

async function postJson(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal, delays: number[] = LONG_WAITS): Promise<unknown> {
  // Free plans usually limit requests per minute, so waits are long enough for that limit to reset.
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
    } catch {
      if (signal?.aborted) throw abortError(signal);
      throw new LlmError("NETWORK", `Could not reach the AI provider at ${new URL(url).host}. Check the address and your connection.`);
    }
    if (res.ok) {
      try {
        return await res.json();
      } catch {
        throw new LlmError("SERVER", "The AI provider returned a response that could not be read.");
      }
    }
    const detail = (await res.text().catch(() => "")).slice(0, 2000);
    if (res.status === 413 || (res.status === 429 && /request too large/i.test(detail))) {
      const [limit, requested] = [/limit:?\s*([\d,]+)/i, /requested:?\s*([\d,]+)/i].map((r) => Number(r.exec(detail)?.[1].replaceAll(",", "")));
      throw new TooLargeError(limit > 0 && requested > limit ? { limit, requested } : null);
    }
    const dailyLimit = res.status === 429 && /per.?day|daily/i.test(detail);
    if (dailyLimit) throw new LlmError("LIMIT", "The AI provider's daily free limit is used up. Retry after it resets, or choose another provider in Settings.");
    if ((res.status === 429 || res.status >= 500) && attempt < delays.length) {
      const wait = requestedWaitMs(res.headers.get("retry-after"), detail);
      await sleep(wait ? Math.min(wait + 500, 65000) : delays[attempt], signal);
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new LlmError("AUTH", "The AI provider rejected the API key. Check it in Settings.");
    if (res.status === 429) throw new LlmError("RATE_LIMIT", "The AI provider's rate limit was reached, even after waiting. Wait a few minutes, then retry.");
    if (res.status >= 500) throw new LlmError("SERVER", `The AI provider had a server error (${res.status}). Retry shortly.`);
    throw new LlmError("BAD_REQUEST", `The AI provider rejected the request (${res.status}): ${detail.slice(0, 400)}`);
  }
}

async function chatOpenAiCompatible(cfg: LlmConfig, req: ChatRequest, delays?: number[]): Promise<ChatResponse> {
  const messages: unknown[] = [{ role: "system", content: req.system }];
  for (const m of req.messages) {
    if (m.role === "tool") messages.push({ role: "tool", tool_call_id: m.toolCallId, name: m.name, content: m.content });
    else if (m.role === "assistant" && m.toolCalls?.length) {
      // Original call objects are sent back unchanged: some providers attach required signatures.
      messages.push({ role: "assistant", content: m.content || null, tool_calls: m.toolCalls.map((c) => c.raw) });
    } else if (m.role === "user" && m.images?.length) {
      messages.push({ role: "user", content: [{ type: "text", text: m.content }, ...m.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.data}` } }))] });
    } else messages.push({ role: m.role, content: m.content });
  }
  const body: Record<string, unknown> = { model: cfg.model, messages, temperature: req.temperature ?? 0.5, max_tokens: req.maxTokens ?? 4096 };
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ type: "function", function: t }));
    body.tool_choice = "auto";
  }
  const headers: Record<string, string> = cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {};
  const json = (await postJson(`${cfg.baseUrl}/chat/completions`, headers, body, req.signal, delays)) as {
    choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    model?: string;
  };
  const message = json.choices?.[0]?.message;
  if (!message) throw new LlmError("SERVER", "The AI provider returned an empty response.");
  const toolCalls: ToolCall[] = (message.tool_calls ?? []).map((c) => {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(c.function.arguments || "{}");
    } catch {
      args = {};
    }
    return { id: c.id, name: c.function.name, args, raw: c };
  });
  return { text: message.content ?? "", toolCalls, inputTokens: json.usage?.prompt_tokens ?? 0, outputTokens: json.usage?.completion_tokens ?? 0, model: json.model ?? cfg.model, truncated: json.choices?.[0]?.finish_reason === "length" };
}

async function chatAnthropic(cfg: LlmConfig, req: ChatRequest, delays?: number[]): Promise<ChatResponse> {
  const messages: { role: string; content: unknown }[] = [];
  for (const m of req.messages) {
    if (m.role === "tool") {
      const block = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content };
      const last = messages[messages.length - 1];
      if (last?.role === "user" && Array.isArray(last.content)) (last.content as unknown[]).push(block);
      else messages.push({ role: "user", content: [block] });
    } else if (m.role === "assistant" && m.toolCalls?.length) {
      const blocks: unknown[] = m.content ? [{ type: "text", text: m.content }] : [];
      for (const c of m.toolCalls) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      messages.push({ role: "assistant", content: blocks });
    } else if (m.role === "user" && m.images?.length) {
      messages.push({ role: "user", content: [...m.images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.data } })), { type: "text", text: m.content }] });
    } else messages.push({ role: m.role, content: m.content });
  }
  const body: Record<string, unknown> = { model: cfg.model, system: req.system, messages, max_tokens: req.maxTokens ?? 4096 };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.tools?.length) body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const json = (await postJson(`${cfg.baseUrl}/v1/messages`, { "x-api-key": cfg.apiKey ?? "", "anthropic-version": "2023-06-01" }, body, req.signal, delays)) as {
    content?: { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }[];
    usage?: { input_tokens?: number; output_tokens?: number };
    model?: string;
    stop_reason?: string;
  };
  const blocks = json.content ?? [];
  return {
    text: blocks.filter((b) => b.type === "text").map((b) => b.text).join(""),
    toolCalls: blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id!, name: b.name!, args: b.input ?? {} })),
    inputTokens: json.usage?.input_tokens ?? 0,
    outputTokens: json.usage?.output_tokens ?? 0,
    model: json.model ?? cfg.model,
    truncated: json.stop_reason === "max_tokens",
  };
}

/** With "shrink", a request that is too big for the provider's plan is sent again with shorter guides and less background. */
async function chatWith(config: LlmConfig, req: ChatRequest, delays?: number[], shrink = true): Promise<ChatResponse & { provider: string }> {
  if (config.problem || !config.provider) throw new LlmError("NOT_CONFIGURED", config.problem ?? "No AI provider is set up.");
  const send = (r: ChatRequest) => (config.provider === "anthropic" ? chatAnthropic(config, r, delays) : chatOpenAiCompatible(config, r, delays));
  let res: ChatResponse;
  try {
    res = await send(req);
  } catch (err) {
    if (err instanceof TooLargeError) {
      const smaller = shrink && err.size ? fitRequest(req, err.size) : null;
      if (!smaller) throw err;
      // Its new size is measured by the provider, so a second round can take out a little more. It ends when nothing is left to cut.
      return chatWith(config, smaller, delays);
    }
    // Some models accept fewer output tokens than our limit. Try again once with a smaller request.
    const tooLarge = err instanceof LlmError && err.code === "BAD_REQUEST" && /max.{0,12}tokens|max_completion|output.{0,12}tokens/i.test(err.message);
    if (!tooLarge || (req.maxTokens ?? 0) <= 4096) throw err;
    res = await send({ ...req, maxTokens: 4096 });
  }
  // Some local servers omit usage numbers, so limits use a rough estimate (4 characters per token).
  if (!res.inputTokens && !res.outputTokens) {
    const sent = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
    res.inputTokens = Math.ceil(sent / 4);
    res.outputTokens = Math.ceil(res.text.length / 4);
  }
  return { ...res, provider: config.provider };
}

/** Errors that mean "this provider cannot answer right now", where the backup should take over. */
const FAILOVER: LlmErrorCode[] = ["SERVER", "NETWORK", "RATE_LIMIT", "TIMEOUT", "LIMIT", "TOO_LARGE"];
/** After the main provider fails, the backup goes first for this long, so every request does not wait on a provider that is down. */
export const MAIN_REST_MS = 10 * 60000;
// Per workspace: one workspace's main provider being down says nothing about another's, which has its own keys.
const llmState = globalThis as unknown as { __pmLlmMainDown?: Map<string, number> };
const mainDownUntil = (llmState.__pmLlmMainDown ??= new Map());

/** Forgets this workspace's rest, so its main provider is tried first again. Other workspaces keep theirs. */
export function resetLlmFailover() {
  mainDownUntil.delete(currentWorkspace().id);
}

/** Lets this workspace's backup go first for the next ten minutes. */
export function markMainDown() {
  mainDownUntil.set(currentWorkspace().id, Date.now() + MAIN_REST_MS);
}

/** True while this workspace's main provider rests after failing. */
export function mainResting(): boolean {
  return Date.now() < (mainDownUntil.get(currentWorkspace().id) ?? 0);
}

/**
 * Sends one request. With a backup provider set in Settings, a busy, down or used-up main provider
 * hands over to the backup by itself, and the main one is tried again after a ten-minute rest.
 */
export async function chat(req: ChatRequest, cfg?: LlmConfig): Promise<ChatResponse & { provider: string }> {
  if (cfg) return chatWith(cfg, req);
  const main = await getLlmConfig();
  const backup = await getLlmConfig("backup");
  const hasBackup = Boolean(backup.provider && !backup.problem);
  if (!hasBackup) return chatWith(main, req);
  if (main.problem || !main.provider) return chatWith(backup, req);
  const resting = mainResting();
  const [first, second] = resting ? [backup, main] : [main, backup];
  // A model that only reads text refuses pictures, so the other provider gets those requests too.
  const pictures = req.messages.some((m) => m.role === "user" && m.images?.length);
  let err1: LlmError;
  try {
    return await chatWith(first, req, SHORT_WAITS, false);
  } catch (err) {
    if (!(err instanceof LlmError) || !(FAILOVER.includes(err.code) || (pictures && err.code === "BAD_REQUEST"))) throw err;
    err1 = err;
  }
  const tooLarge = err1 instanceof TooLargeError;
  // A provider that only refused this request's size or pictures is not down.
  if (!resting && !tooLarge && err1.code !== "BAD_REQUEST") markMainDown();
  try {
    // The short wait is for when the first one can still help after this.
    return await chatWith(second, req, tooLarge || err1.code === "RATE_LIMIT" ? SHORT_WAITS : undefined, !tooLarge);
  } catch (err2) {
    if (!(err2 instanceof LlmError) || req.signal?.aborted) throw err2;
    // The first one does answer, only not to a request this big: it gets a smaller version.
    if (tooLarge) {
      try {
        return await chatWith(first, req);
      } catch (err3) {
        // The size is only half the reason: the owner also needs to know why the bigger one did not answer. Its own
        // code is kept, so work waits for a provider that comes back instead of failing.
        if (!(err3 instanceof TooLargeError) || err2 instanceof TooLargeError) throw err3;
        throw bothFailed(err3, err2, resting);
      }
    }
    // The first one was only out of its allowance for the minute, and the other cannot help today: wait for the first.
    if (err1.code === "RATE_LIMIT" && !err2.retriable) return chatWith(first, req);
    throw bothFailed(err1, err2, resting);
  }
}

/** One error for both providers, with the reason of each. */
function bothFailed(err1: LlmError, err2: LlmError, resting: boolean) {
  const why = (e: LlmError) => (e instanceof TooLargeError ? `It takes at most ${e.size?.limit.toLocaleString("en-US") ?? "a few thousand"} tokens at once, and this request needs more.` : e.message);
  const [mainErr, backupErr] = resting ? [err2, err1] : [err1, err2];
  // If either can recover by itself, the pair can, so the work is tried again soon and not after a day.
  const code = err2.retriable ? err2.code : err1.retriable || err2 instanceof TooLargeError ? err1.code : err2.code;
  return new LlmError(code, `Both AI providers failed. Main: ${why(mainErr)} Backup: ${why(backupErr)}`);
}

/** Sends a tiny real request. Used by the "Test connection" button. */
export async function testLlmConnection(which: "main" | "backup" | LlmConfig = "main") {
  const started = Date.now();
  // Each provider is tested on its own, so a working backup never hides a broken main one.
  const res = await chatWith(typeof which === "string" ? await getLlmConfig(which) : which, { system: "Reply with the single word OK.", messages: [{ role: "user", content: "Connection test" }], maxTokens: 20, signal: AbortSignal.timeout(30000) });
  return { ok: true, model: res.model, reply: res.text.slice(0, 40), ms: Date.now() - started };
}
