import { desc, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { getAuthSecret } from "@/lib/crypto";
import {
  DEFAULT_LIMITS,
  getLimits,
  getPublishWebhook,
  getSecret,
  getSetting,
  getTavilyKey,
  LLM_PRESETS,
  saveSecret,
  setSetting,
} from "@/lib/settings";
import { getImageConfig, getLlmConfig } from "@/lib/settings";

export const GET = route(async () => {
  const db = await getDb();
  const [llm, image, limits, brand, savedLlm, savedImage, tavily, webhook, llmSecret, imageSecret] = await Promise.all([
    getLlmConfig(),
    getImageConfig(),
    getLimits(),
    getSetting<{ primary?: string; ink?: string }>("brand", {}),
    getSetting<Record<string, unknown>>("llm", {}),
    getSetting<Record<string, unknown>>("image", {}),
    getTavilyKey(),
    getPublishWebhook(),
    getSecret("llm.apiKey"),
    getSecret("image.apiKey"),
  ]);
  const since = new Date(Date.now() - 7 * 86400000);
  const usage = await db
    .select({ day: sql<string>`to_char(${schema.usageLog.createdAt}, 'YYYY-MM-DD')`, purpose: schema.usageLog.purpose, tokens: sql<number>`sum(${schema.usageLog.inputTokens} + ${schema.usageLog.outputTokens})::int`, calls: sql<number>`count(*)::int` })
    .from(schema.usageLog)
    .where(gte(schema.usageLog.createdAt, since))
    .groupBy(sql`1`, schema.usageLog.purpose)
    .orderBy(desc(sql`1`));
  const audit = await db.select().from(schema.activityLog).where(sql`${schema.activityLog.actor} = 'user'`).orderBy(desc(schema.activityLog.createdAt)).limit(25);
  // Keys are never sent to the browser. The page only learns whether one is saved.
  return {
    llm: { saved: savedLlm, effective: { provider: llm.provider, model: llm.model, baseUrl: llm.baseUrl, useTools: llm.useTools, fromEnv: llm.fromEnv, problem: llm.problem }, hasKey: Boolean(llm.apiKey), keySavedHere: Boolean(llmSecret) },
    image: { saved: savedImage, effective: { provider: image.provider, model: image.model, baseUrl: image.baseUrl, problem: image.problem }, hasKey: Boolean(image.apiKey), keySavedHere: Boolean(imageSecret) },
    hasTavilyKey: Boolean(tavily),
    hasWebhook: Boolean(webhook),
    limits,
    defaultLimits: DEFAULT_LIMITS,
    brand,
    presets: LLM_PRESETS,
    encryptionReady: Boolean(getAuthSecret()),
    usage,
    audit,
  };
});

const optionalSecret = z.string().trim().max(2000).optional();
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a color such as #3A2BE0.").or(z.literal(""));

const inputSchema = z.object({
  llm: z.object({ provider: z.enum(Object.keys(LLM_PRESETS) as [string, ...string[]]), model: z.string().trim().max(200), baseUrl: z.string().trim().max(500), useTools: z.boolean(), apiKey: optionalSecret, clearKey: z.boolean().optional() }).optional(),
  image: z.object({ provider: z.enum(["", "openai-compatible", "huggingface"]), model: z.string().trim().max(200), baseUrl: z.string().trim().max(500), apiKey: optionalSecret, clearKey: z.boolean().optional() }).optional(),
  tavilyKey: optionalSecret,
  webhookUrl: z.string().trim().url("Enter a full webhook link.").optional().or(z.literal("")),
  limits: z
    .object({
      maxTasksPerWorkflow: z.coerce.number().int().min(1).max(30),
      tokenBudgetPerWorkflow: z.coerce.number().int().min(1000).max(5000000),
      dailyTokenLimit: z.coerce.number().int().min(1000).max(50000000),
      taskTimeoutSec: z.coerce.number().int().min(30).max(1200),
      maxToolIterations: z.coerce.number().int().min(0).max(10),
      maxRevisions: z.coerce.number().int().min(0).max(3),
      maxConcurrentTasks: z.coerce.number().int().min(1).max(5),
      maxInfoRequests: z.coerce.number().int().min(0).max(10),
      maxOutputTokens: z.coerce.number().int().min(1000).max(64000),
      automaticReview: z.boolean(),
    })
    .optional(),
  brand: z.object({ primary: hex, ink: hex }).optional(),
});

export const PUT = route(async (req) => {
  const input = await parseBody(req, inputSchema);
  const needsEncryption = input.llm?.apiKey || input.image?.apiKey || input.tavilyKey || input.webhookUrl;
  if (needsEncryption && !getAuthSecret()) throw new ApiError(400, "AUTH_SECRET is missing, so keys cannot be stored safely. Run npm run setup.", "NO_ENCRYPTION");
  const changed: string[] = [];
  if (input.llm) {
    const { apiKey, clearKey, ...rest } = input.llm;
    await setSetting("llm", rest);
    if (apiKey) await saveSecret("llm.apiKey", apiKey);
    if (clearKey) await saveSecret("llm.apiKey", null);
    await setSetting("integration_tests", {});
    changed.push("AI provider");
  }
  if (input.image) {
    const { apiKey, clearKey, ...rest } = input.image;
    await setSetting("image", rest.provider ? rest : {});
    if (apiKey) await saveSecret("image.apiKey", apiKey);
    if (clearKey) await saveSecret("image.apiKey", null);
    changed.push("image provider");
  }
  if (input.tavilyKey !== undefined) {
    await saveSecret("search.tavilyKey", input.tavilyKey || null);
    changed.push("web search");
  }
  if (input.webhookUrl !== undefined) {
    await saveSecret("publish.webhookUrl", input.webhookUrl || null);
    changed.push("publishing webhook");
  }
  if (input.limits) {
    await setSetting("limits", input.limits);
    changed.push("usage limits");
  }
  if (input.brand) {
    await setSetting("brand", input.brand);
    changed.push("brand colors");
  }
  // Only names of what changed are logged, never the values.
  await logActivity({ action: "Changed settings", detail: changed.join(", "), actor: "user" });
  return { ok: true };
});
