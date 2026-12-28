// Reads settings from the database. In the owner's workspace, environment variables take priority over saved values;
// every other workspace uses only its own saved values (see ownerEnv). Service addresses (*_GRAPH_URL, *_BASE_URL of
// the publishing APIs) and PUBLIC_BASE_URL are server-wide and read from the environment as before.
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ownerEnv } from "@/workspace/context";
import { decrypt, encrypt, getAuthSecret } from "./crypto";

export { ownerEnv };

export type LlmProviderId = "gemini" | "groq" | "openrouter" | "ollama" | "openai" | "anthropic" | "custom" | "mistral";

export const LLM_PRESETS: Record<LlmProviderId, { label: string; baseUrl: string; model: string; needsKey: boolean; cost: string; keyUrl?: string }> = {
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3.6-flash", needsKey: true, cost: "Free tier with rate limits, no card needed. Google may use free-tier prompts to improve its products, so avoid confidential material.", keyUrl: "https://aistudio.google.com/apikey" },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", needsKey: true, cost: "Free plan: about 1,000 requests and 200,000 tokens a day per model, no card. Very fast. A good backup.", keyUrl: "https://console.groq.com/keys" },
  mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest", needsKey: true, cost: "Free Experiment plan, no card, with a large monthly allowance. On the free plan Mistral may use your prompts to train its models, so avoid confidential material.", keyUrl: "https://console.mistral.ai/api-keys" },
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
  maxAiClipsPerDay: number;
  /** The most a launched ad set may spend per day, in the ad account's currency. */
  maxDailyAdBudget: number;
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
  maxAiClipsPerDay: 10,
  maxDailyAdBudget: 1000,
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

/**
 * The AI text provider. "backup" is optional: when the main provider is busy, down or out of its free
 * allowance, requests go to the backup instead (see chat() in src/ai/llm.ts).
 */
export async function getLlmConfig(slot: "main" | "backup" = "main"): Promise<LlmConfig> {
  const key = slot === "main" ? "llm" : "llmBackup";
  const envPrefix = slot === "main" ? "LLM_" : "LLM_BACKUP_";
  const saved = await getSetting<{ provider?: LlmProviderId; model?: string; baseUrl?: string; useTools?: boolean }>(key, {});
  const envProvider = ownerEnv(`${envPrefix}PROVIDER`)?.trim() as LlmProviderId | undefined;
  const provider = (envProvider || saved.provider || null) as LlmProviderId | null;
  const fromEnv = Boolean(envProvider);
  if (!provider || !LLM_PRESETS[provider]) {
    return { provider: null, model: "", baseUrl: "", apiKey: null, useTools: true, fromEnv, problem: slot === "main" ? "No AI provider is set up. Open Settings, choose a provider and add its API key." : "No backup AI provider." };
  }
  const preset = LLM_PRESETS[provider];
  const sameAsSaved = saved.provider === provider;
  const model = ownerEnv(`${envPrefix}MODEL`)?.trim() || (sameAsSaved ? saved.model : "") || preset.model;
  const baseUrl = (ownerEnv(`${envPrefix}BASE_URL`)?.trim() || (sameAsSaved ? saved.baseUrl : "") || preset.baseUrl).replace(/\/+$/, "");
  const apiKey = ownerEnv(`${envPrefix}API_KEY`)?.trim() || (await getSecret(`${key}.apiKey`));
  let problem: string | null = null;
  if (preset.needsKey && !apiKey) problem = `Add your ${preset.label} API key in Settings to use ${slot === "main" ? "the AI agents" : "it as the backup"}.`;
  else if (!model) problem = `Choose a model for ${preset.label} in Settings.`;
  else if (!baseUrl) problem = "Enter the service address (base URL) in Settings.";
  // The backup follows the main provider's tool setting, so agents behave the same on either.
  const useTools = slot === "main" ? (saved.useTools ?? true) : ((await getSetting<{ useTools?: boolean }>("llm", {})).useTools ?? true) && (saved.useTools ?? true);
  return { provider, model, baseUrl, apiKey, useTools, fromEnv, problem };
}

export type ImageProviderId = "openai-compatible" | "huggingface" | "aihorde" | "freefield";

/** The Freefield app that makes pictures by default. Its model, Z-Image Turbo, is Apache-2.0, so ads may use it. */
export const FREEFIELD_IMAGE_APP = "z-image";

/** Freefield names its apps like "z-image" or "video-t2v:lite". Anything else was left from another provider. */
const FREEFIELD_APP = /^[a-z0-9][a-z0-9_-]*(:[a-z]+)?$/;
const isFreefieldApp = (model: string) => FREEFIELD_APP.test(model) && !/^(gpt|dall-e|imagen)-/.test(model);

/** AI Horde works without an account. This public key is the anonymous one, with the lowest queue priority. */
export const AI_HORDE_ANON_KEY = "0000000000";

export async function getImageConfig() {
  const saved = await getSetting<{ provider?: ImageProviderId; model?: string; baseUrl?: string }>("image", {});
  const provider = (ownerEnv("IMAGE_PROVIDER")?.trim() || saved.provider || null) as ImageProviderId | null;
  const model = ownerEnv("IMAGE_MODEL")?.trim() || saved.model || "";
  const baseUrl = (ownerEnv("IMAGE_BASE_URL")?.trim() || saved.baseUrl || "").replace(/\/+$/, "");
  const apiKey = ownerEnv("IMAGE_API_KEY")?.trim() || (await getSecret("image.apiKey"));
  // AI Horde needs no key or model. Without them it runs anonymously on its default models.
  if (provider === "aihorde") return { provider, model, baseUrl: baseUrl || "https://aihorde.net/api/v2", apiKey: apiKey || AI_HORDE_ANON_KEY, problem: null as string | null };
  if (provider === "freefield") {
    // The studio set up for videos serves pictures too. Its address and passcode are taken together or not at all,
    // so a passcode is never sent to another address.
    // Before the provider was changed to Freefield, this form held another provider's model, and so its address too.
    const leftover = Boolean(model) && !isFreefieldApp(model);
    const studio = (await getVideoSlots()).find((x) => x.cfg.provider === "freefield" && !x.cfg.problem)?.cfg;
    // The same address without a passcode of its own is the same studio.
    const shared = !baseUrl || leftover || (!apiKey && studio?.baseUrl === baseUrl) ? studio : null;
    const at = shared ? { baseUrl: shared.baseUrl, apiKey: shared.apiKey } : { baseUrl, apiKey };
    return { provider, model: model && !leftover ? model : FREEFIELD_IMAGE_APP, ...at, shared: Boolean(shared), problem: at.baseUrl ? null : "Enter your Freefield address in Settings." };
  }
  let problem: string | null = null;
  if (!provider) problem = "No AI image provider is set up. Add one in Settings, or use a branded template, which needs no API.";
  else if (!apiKey) problem = "Add the API key for your image provider in Settings.";
  else if (!model) problem = "Choose an image model in Settings.";
  else if (provider === "openai-compatible" && !baseUrl) problem = "Enter the image service address (base URL) in Settings.";
  return { provider, model, baseUrl, apiKey, problem };
}

export type VideoProviderId = "gemini" | "zhipu" | "fal" | "replicate" | "agnes" | "freefield";

export const VIDEO_PRESETS: Record<VideoProviderId, { name: string; label: string; baseUrl: string; model: string; cost: string; keyUrl: string; modelHint: string; /** For a provider whose key is called something else, or is optional. */ keyLabel?: string; linkLabel?: string }> = {
  agnes: {
    name: "Agnes AI",
    label: "Agnes AI (Video 2.5 Flash, free for now)",
    baseUrl: "https://apihub.agnes-ai.com/v1",
    model: "agnes-video-2.5-flash",
    cost: "Agnes Video 2.5 Flash is free for a limited time (list price about $0.025 a second at 720p). Agnes can end the offer at any time, so check its site.",
    keyUrl: "https://platform.agnes-ai.com",
    modelHint: "agnes-video-2.5-flash is the free 720p model. agnes-video-2.5 is the paid, sharper one.",
  },
  zhipu: {
    name: "Zhipu BigModel",
    label: "Zhipu BigModel (CogVideoX-Flash, free)",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "cogvideox-flash",
    cost: "CogVideoX-Flash is free on BigModel. Signing up may need a phone number, and lower quality than paid models is expected.",
    keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
    modelHint: "cogvideox-flash is the free model. Paid ones such as cogvideox-3 also work with this provider.",
  },
  gemini: {
    name: "Google Gemini",
    label: "Google Gemini (Omni Flash)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-omni-1.2-flash",
    cost: "Paid per second of video on Google's paid tier. Check ai.google.dev/pricing before generating.",
    keyUrl: "https://aistudio.google.com/apikey",
    modelHint: "Google retires video models often. If generation reports an unknown model, enter the current one from Google's model list.",
  },
  fal: {
    name: "fal.ai",
    label: "fal.ai (many video models)",
    baseUrl: "https://queue.fal.run",
    model: "",
    cost: "Paid per clip or per second, depending on the model. Prices are on each model's page at fal.ai.",
    keyUrl: "https://fal.ai/dashboard/keys",
    modelHint: "The model's endpoint id from its fal.ai page. For reels, a Kling or Seedance text-to-video endpoint gives the most realistic people and products; a Wan endpoint is the cheapest. Copy the id exactly from the model's API tab.",
  },
  replicate: {
    name: "Replicate",
    label: "Replicate (many video models)",
    baseUrl: "https://api.replicate.com/v1",
    model: "",
    cost: "Paid per run or per second, depending on the model. Prices are on each model's page at replicate.com.",
    keyUrl: "https://replicate.com/account/api-tokens",
    modelHint: "owner/model-name from the model's Replicate page, such as wan-video/wan-2.2-t2v-fast (about $0.05 a clip, the cheapest good one). Add :version to pin one version.",
  },
  freefield: {
    name: "Freefield",
    label: "Freefield (open models on your own or a rented GPU)",
    baseUrl: "",
    model: "video-t2v",
    cost: "No charge per clip on your own graphics card. On a rented one (RunPod, Vast.ai, Modal) you pay its owner by the hour while it runs. A small card, such as 8 GB, is slow and needs a lot of system memory too.",
    keyUrl: "https://github.com/neuregex/freefield",
    linkLabel: "How to run it",
    keyLabel: "Passcode",
    modelHint: "The app's name. video-t2v (LTX-2.5) may be used in ads by companies earning under $10 million a year. h3-video's licence does not allow its videos in the US, EU, UK or South Korea. Add :lite for the smaller version, for example video-t2v:lite.",
  },
};

export type VideoConfig = {
  provider: VideoProviderId | null;
  model: string;
  baseUrl: string;
  apiKey: string | null;
  /** Extra inputs sent to marketplace models, because each model names its options differently. */
  extraInput: Record<string, unknown>;
  problem: string | null;
};

/** How many backup video providers can be saved, after the main one. */
export const VIDEO_BACKUP_SLOTS = 4;
/** 0 (or "main") is the provider tried first. 1 to 4 (1 is also "backup") are the backups, tried in order. */
export type VideoSlot = "main" | "backup" | number;
export const slotNumber = (slot: VideoSlot) => (slot === "main" ? 0 : slot === "backup" ? 1 : slot);
/** Where each slot is saved. Slot 0 and 1 keep their first names, so settings saved earlier still work. */
export const videoSettingKey = (slot: VideoSlot) => ["video", "videoBackup"][slotNumber(slot)] ?? `videoBackup${slotNumber(slot)}`;
export const videoSecretKey = (slot: VideoSlot) => ["video.apiKey", "video.backupKey"][slotNumber(slot)] ?? `video.backupKey${slotNumber(slot)}`;
const videoEnvName = (name: string, n: number) => (n === 0 ? name : name.replace("VIDEO_", n === 1 ? "VIDEO_BACKUP_" : `VIDEO_BACKUP${n}_`));
export const videoSlotLabel = (slot: VideoSlot) => (slotNumber(slot) === 0 ? "main" : `backup ${slotNumber(slot)}`);

/**
 * The provider in one slot. A clip that fails, is blocked or hits a limit moves on to the next backup that is
 * ready, for example another provider, or the same one with a second account's key.
 */
export async function getVideoConfig(slot: VideoSlot = "main"): Promise<VideoConfig> {
  const n = slotNumber(slot);
  const saved = await getSetting<{ provider?: VideoProviderId; model?: string; baseUrl?: string; extraInput?: Record<string, unknown> }>(videoSettingKey(n), {});
  const env = (name: string) => ownerEnv(videoEnvName(name, n))?.trim() || undefined;
  const envProvider = env("VIDEO_PROVIDER") as VideoProviderId | undefined;
  const provider = (envProvider || saved.provider || null) as VideoProviderId | null;
  if (!provider || !VIDEO_PRESETS[provider]) {
    return { provider: null, model: "", baseUrl: "", apiKey: null, extraInput: {}, problem: n === 0 ? "No AI video provider is set up. Add one in Settings to generate AI clips. Slide-style rendering works without one." : `Backup video provider ${n} is not set up.` };
  }
  const preset = VIDEO_PRESETS[provider];
  const sameAsSaved = saved.provider === provider;
  const model = env("VIDEO_MODEL") || (sameAsSaved ? saved.model : "") || preset.model;
  const baseUrl = (env("VIDEO_BASE_URL") || (sameAsSaved ? saved.baseUrl : "") || preset.baseUrl).replace(/\/+$/, "");
  const apiKey = env("VIDEO_API_KEY") || (await getSecret(videoSecretKey(n)));
  const extraInput = sameAsSaved && saved.extraInput && typeof saved.extraInput === "object" ? saved.extraInput : {};
  let problem: string | null = null;
  if (provider === "freefield") problem = baseUrl ? null : "Enter your Freefield address in Settings.";
  else if (!apiKey) problem = `Add your ${preset.name} API key in Settings to generate AI clips.`;
  else if (!model) problem = `Choose a video model for ${preset.name} in Settings.`;
  return { provider, model, baseUrl, apiKey, extraInput, problem };
}

/** Every video slot in order: the main provider first, then the backups. */
export async function getVideoSlots() {
  return Promise.all(Array.from({ length: VIDEO_BACKUP_SLOTS + 1 }, async (_, slot) => ({ slot, cfg: await getVideoConfig(slot) })));
}

/** The provider a new clip starts with: the main one, or the first backup that is ready. */
export async function firstReadyVideo() {
  const slots = await getVideoSlots();
  return slots.find((x) => !x.cfg.problem) ?? slots[0];
}

export type MetaConfig = {
  graphUrl: string;
  apiVersion: string;
  accessToken: string | null;
  adAccountId: string;
  pageId: string;
  instagramUserId: string;
  /** Where competitor ads are searched. Meta's Ad Library API only returns ordinary ads that ran in the EU. */
  adLibraryCountries: string[];
  problem: string | null;
};

export const META_DEFAULT_VERSION = "v26.0";

export async function getMetaConfig(): Promise<MetaConfig> {
  const saved = await getSetting<{ apiVersion?: string; adAccountId?: string; pageId?: string; instagramUserId?: string; adLibraryCountries?: string[] }>("meta", {});
  const accessToken = ownerEnv("META_ACCESS_TOKEN")?.trim() || (await getSecret("meta.accessToken"));
  const rawAccount = (ownerEnv("META_AD_ACCOUNT_ID")?.trim() || saved.adAccountId || "").replace(/^act_/, "");
  const adAccountId = rawAccount ? `act_${rawAccount}` : "";
  const pageId = ownerEnv("META_PAGE_ID")?.trim() || saved.pageId || "";
  let problem: string | null = null;
  if (!accessToken) problem = "Add a Meta access token in Settings to launch ads and read results.";
  else if (!adAccountId) problem = "Add your Meta ad account ID in Settings.";
  else if (!pageId) problem = "Add the Facebook Page ID that ads run from in Settings.";
  return {
    graphUrl: (process.env.META_GRAPH_URL?.trim() || "https://graph.facebook.com").replace(/\/+$/, ""),
    apiVersion: saved.apiVersion || META_DEFAULT_VERSION,
    accessToken,
    adAccountId,
    pageId,
    instagramUserId: saved.instagramUserId || "",
    adLibraryCountries: saved.adLibraryCountries?.length ? saved.adLibraryCountries : ["DE", "FR", "IE", "NL"],
    problem,
  };
}

/** Free stock video from Pexels. A key is free at pexels.com/api. */
export async function getPexelsKey() {
  return ownerEnv("PEXELS_API_KEY")?.trim() || (await getSecret("stock.pexelsKey"));
}

/** Free stock video from Pixabay. A key is free with a Pixabay account, at pixabay.com/api/docs. */
export async function getPixabayKey() {
  return ownerEnv("PIXABAY_API_KEY")?.trim() || (await getSecret("stock.pixabayKey"));
}

export type CmoAutonomy = "approve_each" | "approve_plan" | "full";
export type CmoPublishMode = "auto" | "whatsapp";

export type CmoConfig = {
  /** approve_each: every post is approved on WhatsApp. approve_plan: one approval for the plan. full: nothing waits for a person. */
  autonomy: CmoAutonomy;
  /** auto: posts go to Instagram and LinkedIn by themselves. whatsapp: posts are sent to you to upload. */
  publishMode: CmoPublishMode;
  channels: ("instagram" | "linkedin" | "devto" | "blog")[];
  /** Minutes east of UTC, used for posting times. India is 330. */
  utcOffsetMinutes: number;
  maxPostsPerMission: number;
  /** Ads Ember makes for each goal. 0 means posts only. Launching an ad always needs the owner. */
  maxAdsPerMission: number;
  enabled: boolean;
  /**
   * Reels and Video Studio storyboards get footage by themselves: an AI clip per scene when a video provider
   * is set up, then free stock video for any scene still empty. Manual buttons keep working either way.
   */
  autoFootage: boolean;
};

export async function getCmoConfig(): Promise<CmoConfig> {
  const saved = await getSetting<Partial<CmoConfig>>("cmo", {});
  return {
    autonomy: saved.autonomy ?? "full",
    publishMode: saved.publishMode ?? "whatsapp",
    channels: saved.channels?.length ? saved.channels : ["instagram", "linkedin"],
    utcOffsetMinutes: saved.utcOffsetMinutes ?? 330,
    maxPostsPerMission: saved.maxPostsPerMission ?? 7,
    maxAdsPerMission: saved.maxAdsPerMission ?? 3,
    enabled: saved.enabled ?? true,
    autoFootage: saved.autoFootage ?? true,
  };
}

export type WhatsAppConfig = { graphUrl: string; apiVersion: string; token: string | null; phoneNumberId: string; appSecret: string | null; verifyToken: string | null; ownerPhone: string; templateName: string; templateLang: string; problem: string | null };

export async function getWhatsAppConfig(): Promise<WhatsAppConfig> {
  const saved = await getSetting<{ phoneNumberId?: string; ownerPhone?: string; apiVersion?: string; templateName?: string; templateLang?: string }>("whatsapp", {});
  const token = ownerEnv("WHATSAPP_TOKEN")?.trim() || (await getSecret("whatsapp.token"));
  const appSecret = ownerEnv("WHATSAPP_APP_SECRET")?.trim() || (await getSecret("whatsapp.appSecret"));
  const verifyToken = ownerEnv("WHATSAPP_VERIFY_TOKEN")?.trim() || (await getSecret("whatsapp.verifyToken"));
  const phoneNumberId = ownerEnv("WHATSAPP_PHONE_NUMBER_ID")?.trim() || saved.phoneNumberId || "";
  const ownerPhone = (ownerEnv("WHATSAPP_OWNER_PHONE")?.trim() || saved.ownerPhone || "").replace(/\D/g, "");
  let problem: string | null = null;
  if (!token) problem = "Add the WhatsApp access token in Settings.";
  else if (!phoneNumberId) problem = "Add the WhatsApp phone number ID in Settings.";
  else if (!ownerPhone) problem = "Add your own WhatsApp number in Settings, so the bot knows who to talk to.";
  else if (!appSecret) problem = "Add the Meta app secret in Settings, so incoming messages can be checked.";
  return {
    graphUrl: (process.env.WHATSAPP_GRAPH_URL?.trim() || "https://graph.facebook.com").replace(/\/+$/, ""),
    apiVersion: saved.apiVersion || "v26.0",
    token,
    phoneNumberId,
    appSecret,
    verifyToken,
    ownerPhone,
    templateName: saved.templateName ?? "",
    templateLang: saved.templateLang || "en",
    problem,
  };
}

export type LinkedInConfig = { baseUrl: string; version: string; token: string | null; author: string; problem: string | null };

export async function getLinkedInConfig(): Promise<LinkedInConfig> {
  const saved = await getSetting<{ author?: string; version?: string }>("linkedin", {});
  const token = ownerEnv("LINKEDIN_TOKEN")?.trim() || (await getSecret("linkedin.token"));
  const author = ownerEnv("LINKEDIN_AUTHOR")?.trim() || saved.author || "";
  let problem: string | null = null;
  if (!token) problem = "Add a LinkedIn access token in Settings.";
  else if (!/^urn:li:(person|organization):[A-Za-z0-9_-]+$/.test(author)) problem = "Add who posts on LinkedIn in Settings: urn:li:organization:<id> for the company page, or urn:li:person:<id> for your profile.";
  return { baseUrl: (process.env.LINKEDIN_BASE_URL?.trim() || "https://api.linkedin.com").replace(/\/+$/, ""), version: saved.version || "202610", token, author, problem };
}

/** The address the internet can reach this app at, such as the tunnel or domain. Instagram downloads posts from it. */
export async function getPublicBaseUrl() {
  const saved = await getSetting<{ url?: string }>("publicUrl", {});
  return (process.env.PUBLIC_BASE_URL?.trim() || saved.url || "").replace(/\/+$/, "");
}

export type DevtoConfig = { baseUrl: string; apiKey: string | null; publish: boolean; problem: string | null };

/** dev.to (Forem): articles are posted with the owner's API key, as published posts or as drafts. */
export async function getDevtoConfig(): Promise<DevtoConfig> {
  const saved = await getSetting<{ publish?: boolean }>("devto", {});
  const apiKey = ownerEnv("DEVTO_API_KEY")?.trim() || (await getSecret("devto.apiKey"));
  return { baseUrl: (process.env.DEVTO_BASE_URL?.trim() || "https://dev.to/api").replace(/\/+$/, ""), apiKey, publish: saved.publish ?? true, problem: apiKey ? null : "Add a dev.to API key in Settings, under AI CMO (dev.to, Settings, Extensions, DEV Community API Keys)." };
}

export type BlogConfig = { apiUrl: string; token: string | null; repo: string; branch: string; folder: string; siteUrl: string; problem: string | null };

/** A GitHub Pages blog (Jekyll): each article is committed as a Markdown post with its cover picture. */
export async function getBlogConfig(): Promise<BlogConfig> {
  const saved = await getSetting<{ repo?: string; branch?: string; folder?: string; siteUrl?: string }>("blog", {});
  const token = ownerEnv("BLOG_GITHUB_TOKEN")?.trim() || (await getSecret("blog.githubToken"));
  const repo = (ownerEnv("BLOG_REPO")?.trim() || saved.repo || "").replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  let problem: string | null = null;
  if (!token) problem = "Add a GitHub token with access to the blog repository in Settings, under AI CMO.";
  else if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) problem = "Enter the blog repository as owner/name in Settings, under AI CMO.";
  const [owner, name] = repo.split("/");
  return {
    apiUrl: (process.env.GITHUB_API_URL?.trim() || "https://api.github.com").replace(/\/+$/, ""),
    token,
    repo,
    branch: saved.branch || "main",
    folder: (saved.folder || "_posts").replace(/^\/+|\/+$/g, ""),
    siteUrl: (saved.siteUrl || (owner ? (name?.toLowerCase() === `${owner.toLowerCase()}.github.io` ? `https://${owner.toLowerCase()}.github.io` : `https://${owner.toLowerCase()}.github.io/${name}`) : "")).replace(/\/+$/, ""),
    problem,
  };
}

export async function getTavilyKey() {
  return ownerEnv("TAVILY_API_KEY")?.trim() || (await getSecret("search.tavilyKey"));
}

/** A second search service, used when Tavily has no key or is out of its allowance. */
export async function getFirecrawlKey() {
  return ownerEnv("FIRECRAWL_API_KEY")?.trim() || (await getSecret("search.firecrawlKey"));
}

export async function getPublishWebhook() {
  return ownerEnv("PUBLISH_WEBHOOK_URL")?.trim() || (await getSecret("publish.webhookUrl"));
}
