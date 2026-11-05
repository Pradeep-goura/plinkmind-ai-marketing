// Reads settings from the database. Environment variables take priority over saved values.
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { decrypt, encrypt, getAuthSecret } from "./crypto";

export type LlmProviderId = "gemini" | "groq" | "openrouter" | "ollama" | "openai" | "anthropic" | "custom";

export const LLM_PRESETS: Record<LlmProviderId, { label: string; baseUrl: string; model: string; needsKey: boolean; cost: string; keyUrl?: string }> = {
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3.6-flash", needsKey: true, cost: "Free tier with rate limits, no card needed. Google may use free-tier prompts to improve its products, so avoid confidential material.", keyUrl: "https://aistudio.google.com/apikey" },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", needsKey: true, cost: "Free plan with rate limits. Paid plans are optional.", keyUrl: "https://console.groq.com/keys" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "", needsKey: true, cost: "Some models are free and rate-limited. Others charge per use. Pick a model marked free.", keyUrl: "https://openrouter.ai/keys" },
  ollama: { label: "Ollama (on your computer)", baseUrl: "http://localhost:11434/v1", model: "llama3.1", needsKey: false, cost: "Free and private. Runs on your own computer, so speed depends on your hardware." },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "", needsKey: true, cost: "Paid per use.", keyUrl: "https://platform.openai.com/api-keys" },
  anthropic: { label: "Anthropic Claude", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-5-5", needsKey: true, cost: "Paid per use.", keyUrl: "https://console.anthropic.com/" },
  custom: { label: "Other OpenAI-compatible service", baseUrl: "", model: "", needsKey: false, cost: "Depends on the service." },
};

export type Limits = {
  maxTasksPerWorkflow: number;
  tokenBudgetPerWorkflow: number;
  dailyTokenLimit: number;
  taskTimeoutSec: number;
  maxToolIterations: number;
  maxRevisions: number;
  maxConcurrentTasks: number;
  maxInfoRequests: number;
  maxOutputTokens: number;
  automaticReview: boolean;
};

export const DEFAULT_LIMITS: Limits = {
  maxTasksPerWorkflow: 12,
  tokenBudgetPerWorkflow: 250000,
  dailyTokenLimit: 1000000,
  taskTimeoutSec: 600,
  maxToolIterations: 3,
  maxRevisions: 1,
  maxConcurrentTasks: 1,
  maxInfoRequests: 3,
  maxOutputTokens: 16000,
  automaticReview: true,
};

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const db = await getDb();
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  return row ? (row.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown) {
  const db = await getDb();
  await db
    .insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
}

export async function saveSecret(key: string, plain: string | null) {
  const db = await getDb();
  if (!plain) {
    await db.delete(schema.secrets).where(eq(schema.secrets.key, key));
    return;
  }
  const ciphertext = encrypt(plain);
  await db
    .insert(schema.secrets)
    .values({ key, ciphertext })
    .onConflictDoUpdate({ target: schema.secrets.key, set: { ciphertext, updatedAt: new Date() } });
}

export async function getSecret(key: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db.select().from(schema.secrets).where(eq(schema.secrets.key, key));
  if (!row || !getAuthSecret()) return null;
  try {
    return decrypt(row.ciphertext);
  } catch {
    return null; // The AUTH_SECRET changed, so the key must be entered again.
  }
}

export async function getLimits(): Promise<Limits> {
  return { ...DEFAULT_LIMITS, ...(await getSetting<Partial<Limits>>("limits", {})) };
}

export type LlmConfig = {
  provider: LlmProviderId | null;
  model: string;
  baseUrl: string;
  apiKey: string | null;
  useTools: boolean;
  fromEnv: boolean;
  problem: string | null;
};

export async function getLlmConfig(): Promise<LlmConfig> {
  const saved = await getSetting<{ provider?: LlmProviderId; model?: string; baseUrl?: string; useTools?: boolean }>("llm", {});
  const envProvider = process.env.LLM_PROVIDER?.trim() as LlmProviderId | undefined;
  const provider = (envProvider || saved.provider || null) as LlmProviderId | null;
  const fromEnv = Boolean(envProvider);
  if (!provider || !LLM_PRESETS[provider]) {
    return { provider: null, model: "", baseUrl: "", apiKey: null, useTools: true, fromEnv, problem: "No AI provider is set up. Open Settings, choose a provider and add its API key." };
  }
  const preset = LLM_PRESETS[provider];
  const sameAsSaved = saved.provider === provider;
  const model = process.env.LLM_MODEL?.trim() || (sameAsSaved ? saved.model : "") || preset.model;
  const baseUrl = (process.env.LLM_BASE_URL?.trim() || (sameAsSaved ? saved.baseUrl : "") || preset.baseUrl).replace(/\/+$/, "");
  const apiKey = process.env.LLM_API_KEY?.trim() || (await getSecret("llm.apiKey"));
  let problem: string | null = null;
  if (preset.needsKey && !apiKey) problem = `Add your ${preset.label} API key in Settings to use the AI agents.`;
  else if (!model) problem = `Choose a model for ${preset.label} in Settings.`;
  else if (!baseUrl) problem = "Enter the service address (base URL) in Settings.";
  return { provider, model, baseUrl, apiKey, useTools: saved.useTools ?? true, fromEnv, problem };
}

export type ImageProviderId = "openai-compatible" | "huggingface";

export async function getImageConfig() {
  const saved = await getSetting<{ provider?: ImageProviderId; model?: string; baseUrl?: string }>("image", {});
  const provider = (process.env.IMAGE_PROVIDER?.trim() || saved.provider || null) as ImageProviderId | null;
  const model = process.env.IMAGE_MODEL?.trim() || saved.model || "";
  const baseUrl = (process.env.IMAGE_BASE_URL?.trim() || saved.baseUrl || "").replace(/\/+$/, "");
  const apiKey = process.env.IMAGE_API_KEY?.trim() || (await getSecret("image.apiKey"));
  let problem: string | null = null;
  if (!provider) problem = "No AI image provider is set up. Add one in Settings, or use a branded template, which needs no API.";
  else if (!apiKey) problem = "Add the API key for your image provider in Settings.";
  else if (!model) problem = "Choose an image model in Settings.";
  else if (provider === "openai-compatible" && !baseUrl) problem = "Enter the image service address (base URL) in Settings.";
  return { provider, model, baseUrl, apiKey, problem };
}

export async function getTavilyKey() {
  return process.env.TAVILY_API_KEY?.trim() || (await getSecret("search.tavilyKey"));
}

export async function getPublishWebhook() {
  return process.env.PUBLISH_WEBHOOK_URL?.trim() || (await getSecret("publish.webhookUrl"));
}
