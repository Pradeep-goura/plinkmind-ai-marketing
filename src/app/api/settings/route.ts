import { desc, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { saveWhatsAppNumber } from "@/accounts/whatsapp-numbers";
import { getAuthSecret } from "@/lib/crypto";
import {
  DEFAULT_LIMITS,
  getLimits,
  getPublishWebhook,
  getSecret,
  getSetting,
  getTavilyKey,
  getFirecrawlKey,
  getMetaConfig,
  getCmoConfig,
  getWhatsAppConfig,
  getLinkedInConfig,
  getDevtoConfig,
  getBlogConfig,
  getPublicBaseUrl,
  getPexelsKey,
  getPixabayKey,
  getVideoConfig,
  VIDEO_BACKUP_SLOTS,
  videoSecretKey,
  videoSettingKey,
  LLM_PRESETS,
  VIDEO_PRESETS,
  saveSecret,
  setSetting,
} from "@/lib/settings";
import { getImageConfig, getLlmConfig, ownerEnv } from "@/lib/settings";
import { getVoice } from "@/cmo/voice";
import { resetLlmFailover } from "@/ai/llm";

export const GET = route(async () => {
  const db = await getDb();
  const [llm, image, video, limits, brand, savedLlm, savedImage, tavily, webhook, llmSecret, imageSecret, videoSecret] = await Promise.all([
    getLlmConfig(),
    getImageConfig(),
    getVideoConfig(),
    getLimits(),
    getSetting<{ primary?: string; ink?: string }>("brand", {}),
    getSetting<Record<string, unknown>>("llm", {}),
    getSetting<Record<string, unknown>>("image", {}),
    getTavilyKey(),
    getPublishWebhook(),
    getSecret("llm.apiKey"),
    getSecret("image.apiKey"),
    getSecret("video.apiKey"),
  ]);
  const [meta, metaSecret] = await Promise.all([getMetaConfig(), getSecret("meta.accessToken")]);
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
    llmBackup: await (async () => {
      const b = await getLlmConfig("backup");
      return { provider: b.provider, model: b.model, baseUrl: b.baseUrl, problem: b.provider ? b.problem : null, hasKey: Boolean(b.apiKey), keySavedHere: Boolean(await getSecret("llmBackup.apiKey")) };
    })(),
    llm: { saved: savedLlm, effective: { provider: llm.provider, model: llm.model, baseUrl: llm.baseUrl, useTools: llm.useTools, fromEnv: llm.fromEnv, problem: llm.problem }, hasKey: Boolean(llm.apiKey), keySavedHere: Boolean(llmSecret) },
    // An address shared with the video studio is not shown as this form's own, or saving would copy it and miss later changes.
    image: { saved: savedImage, effective: { provider: image.provider, model: image.model, baseUrl: "shared" in image && image.shared ? "" : image.baseUrl, problem: image.problem }, hasKey: Boolean(image.apiKey), keySavedHere: Boolean(imageSecret) },
    video: { effective: { provider: video.provider, model: video.model, baseUrl: video.baseUrl, extraInput: video.extraInput, problem: video.problem }, hasKey: Boolean(video.apiKey), keySavedHere: Boolean(videoSecret), fromEnv: Boolean(ownerEnv("VIDEO_PROVIDER")?.trim()) },
    // The backups, tried in order when a provider fails, blocks a clip or reaches its limit.
    videoBackups: await Promise.all(
      Array.from({ length: VIDEO_BACKUP_SLOTS }, async (_, i) => {
        const slot = i + 1;
        const b = await getVideoConfig(slot);
        const secret = await getSecret(videoSecretKey(slot));
        return { slot, effective: { provider: b.provider, model: b.model, baseUrl: b.baseUrl, extraInput: b.extraInput, problem: b.problem }, hasKey: Boolean(b.apiKey), keySavedHere: Boolean(secret), fromEnv: Boolean(ownerEnv(slot === 1 ? "VIDEO_BACKUP_PROVIDER" : `VIDEO_BACKUP${slot}_PROVIDER`)?.trim()) };
      }),
    ),
    videoPresets: VIDEO_PRESETS,
    meta: { apiVersion: meta.apiVersion, adAccountId: meta.adAccountId, pageId: meta.pageId, instagramUserId: meta.instagramUserId, adLibraryCountries: meta.adLibraryCountries, problem: meta.problem, hasToken: Boolean(meta.accessToken), tokenSavedHere: Boolean(metaSecret) },
    hasTavilyKey: Boolean(tavily),
    hasFirecrawlKey: Boolean(await getFirecrawlKey()),
    hasPexelsKey: Boolean(await getPexelsKey()),
    hasPixabayKey: Boolean(await getPixabayKey()),
    cmo: { ...(await getCmoConfig()), freeImages: (await getSetting<{ freeImages?: boolean }>("cmo", {})).freeImages !== false },
    voice: await getVoice(),
    publicUrl: await getPublicBaseUrl(),
    whatsapp: await (async () => {
      const w = await getWhatsAppConfig();
      return { phoneNumberId: w.phoneNumberId, ownerPhone: w.ownerPhone, apiVersion: w.apiVersion, templateName: w.templateName, templateLang: w.templateLang, hasToken: Boolean(w.token), hasAppSecret: Boolean(w.appSecret), hasVerifyToken: Boolean(w.verifyToken), problem: w.problem };
    })(),
    linkedin: await (async () => {
      const l = await getLinkedInConfig();
      return { author: l.author, version: l.version, hasToken: Boolean(l.token), problem: l.problem };
    })(),
    devto: await (async () => {
      const d = await getDevtoConfig();
      return { publish: d.publish, hasKey: Boolean(d.apiKey), problem: d.problem };
    })(),
    blog: await (async () => {
      const b = await getBlogConfig();
      const saved = await getSetting<{ siteUrl?: string; folder?: string; branch?: string }>("blog", {});
      return { repo: b.repo, branch: saved.branch ?? "", folder: saved.folder ?? "", siteUrl: saved.siteUrl ?? "", effectiveSiteUrl: b.siteUrl, hasToken: Boolean(b.token), problem: b.problem };
    })(),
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

/**
 * Freefield works without a passcode, so a key saved for another provider would be sent to it unnoticed.
 * Switching to or from Freefield therefore removes the old key first.
 */
async function dropOtherKey(setting: string, secret: string, next: string) {
  const before = (await getSetting<{ provider?: string }>(setting, {})).provider ?? "";
  if (next && before !== next && (next === "freefield" || before === "freefield")) await saveSecret(secret, null);
}

const inputSchema = z.object({
  llm: z.object({ provider: z.enum(Object.keys(LLM_PRESETS) as [string, ...string[]]), model: z.string().trim().max(200), baseUrl: z.string().trim().max(500), useTools: z.boolean(), apiKey: optionalSecret, clearKey: z.boolean().optional() }).optional(),
  llmBackup: z.object({ provider: z.enum(["", ...Object.keys(LLM_PRESETS)] as [string, ...string[]]), model: z.string().trim().max(200), baseUrl: z.string().trim().max(500), apiKey: optionalSecret, clearKey: z.boolean().optional() }).optional(),
  image: z.object({ provider: z.enum(["", "openai-compatible", "huggingface", "aihorde", "freefield"]), model: z.string().trim().max(200), baseUrl: z.string().trim().max(500), apiKey: optionalSecret, clearKey: z.boolean().optional() }).optional(),
  video: z
    .object({
      provider: z.enum(["", ...Object.keys(VIDEO_PRESETS)] as [string, ...string[]]),
      model: z.string().trim().max(200),
      baseUrl: z.string().trim().max(500).refine((v) => !v || /^https?:\/\//.test(v), "Enter a full address starting with https://"),
      extraInput: z.string().trim().max(4000).transform((v, ctx) => {
        if (!v) return {};
        try {
          const parsed = JSON.parse(v);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
        } catch {
          /* reported below */
        }
        ctx.addIssue({ code: "custom", message: 'Extra model inputs must be a JSON object, such as {"duration": "5"}.' });
        return z.NEVER;
      }),
      apiKey: optionalSecret,
      clearKey: z.boolean().optional(),
    })
    .optional(),
  videoBackup: z
    .object({
      /** Which backup: 1 is tried first after the main provider, then 2, 3 and 4. */
      slot: z.number().int().min(1).max(VIDEO_BACKUP_SLOTS).optional(),
      provider: z.enum(["", ...Object.keys(VIDEO_PRESETS)] as [string, ...string[]]),
      model: z.string().trim().max(200),
      baseUrl: z.string().trim().max(500).refine((v) => !v || /^https?:\/\//.test(v), "Enter a full address starting with https://"),
      extraInput: z.string().trim().max(4000).transform((v, ctx) => {
        if (!v) return {};
        try {
          const parsed = JSON.parse(v);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
        } catch {
          /* reported below */
        }
        ctx.addIssue({ code: "custom", message: 'Extra model inputs must be a JSON object, such as {"duration": "5"}.' });
        return z.NEVER;
      }),
      apiKey: optionalSecret,
      clearKey: z.boolean().optional(),
    })
    .optional(),
  meta: z
    .object({
      apiVersion: z.string().trim().regex(/^v\d{2}\.\d$/, "Enter a version such as v26.0").or(z.literal("")),
      adAccountId: z.string().trim().regex(/^(act_)?\d{5,25}$/, "The ad account ID is a number, such as act_1234567890").or(z.literal("")),
      pageId: z.string().trim().regex(/^\d{5,25}$/, "The Page ID is a number").or(z.literal("")),
      instagramUserId: z.string().trim().regex(/^\d{5,25}$/, "The Instagram account ID is a number").or(z.literal("")),
      adLibraryCountries: z.string().trim().max(100).transform((v) => v.split(/[\s,]+/).map((c) => c.toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c))),
      accessToken: optionalSecret,
      clearToken: z.boolean().optional(),
    })
    .optional(),
  tavilyKey: optionalSecret,
  firecrawlKey: optionalSecret,
  pexelsKey: optionalSecret,
  pixabayKey: optionalSecret,
  cmo: z
    .object({
      autonomy: z.enum(["approve_each", "approve_plan", "full"]),
      publishMode: z.enum(["auto", "whatsapp"]),
      channels: z.array(z.enum(["instagram", "linkedin", "devto", "blog"])).min(1, "Choose at least one channel."),
      utcOffsetMinutes: z.coerce.number().int().min(-720).max(840),
      maxPostsPerMission: z.coerce.number().int().min(1).max(14),
      maxAdsPerMission: z.coerce.number().int().min(0).max(8).default(3),
      enabled: z.boolean(),
      freeImages: z.boolean(),
      autoFootage: z.boolean().default(true),
    })
    .optional(),
  voice: z.object({ business: z.string().max(4000), offer: z.string().max(1000), prices: z.string().max(1000), samples: z.string().max(8000), neverSay: z.string().max(1000), rules: z.string().max(3000) }).optional(),
  publicUrl: z.string().trim().max(300).refine((v) => !v || /^https:\/\/[^\s/]+/.test(v), "Enter the full public address, starting with https://").optional(),
  whatsapp: z
    .object({
      phoneNumberId: z.string().trim().regex(/^\d{5,25}$/, "The phone number ID is a number from the WhatsApp dashboard").or(z.literal("")),
      ownerPhone: z.string().trim().max(20).transform((v) => v.replace(/\D/g, "")).refine((v) => !v || v.length >= 8, "Enter your number with the country code, such as 919876543210"),
      templateName: z.string().trim().max(100).regex(/^[a-z0-9_]*$/, "Template names use lowercase letters, numbers and _").or(z.literal("")),
      templateLang: z.string().trim().max(10),
      token: optionalSecret,
      appSecret: optionalSecret,
      verifyToken: optionalSecret,
    })
    .optional(),
  linkedin: z
    .object({
      author: z.string().trim().regex(/^urn:li:(person|organization):[A-Za-z0-9_-]+$/, "Use urn:li:organization:<id> or urn:li:person:<id>").or(z.literal("")),
      version: z.string().trim().regex(/^\d{6}$/, "Use a version such as 202610").or(z.literal("")),
      token: optionalSecret,
    })
    .optional(),
  devto: z.object({ publish: z.boolean(), apiKey: optionalSecret }).optional(),
  blog: z
    .object({
      repo: z.string().trim().max(200).transform((v) => v.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "")).refine((v) => !v || /^[\w.-]+\/[\w.-]+$/.test(v), "Enter the repository as owner/name"),
      branch: z.string().trim().max(100),
      folder: z.string().trim().max(100),
      siteUrl: z.string().trim().max(300).refine((v) => !v || /^https:\/\//.test(v), "The blog address starts with https://"),
      token: optionalSecret,
    })
    .optional(),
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
      maxAiClipsPerDay: z.coerce.number().int().min(0).max(200),
      maxDailyAdBudget: z.coerce.number().min(0).max(10000000),
      automaticReview: z.boolean(),
    })
    .optional(),
  brand: z.object({ primary: hex, ink: hex }).optional(),
});

export const PUT = route(async (req) => {
  const input = await parseBody(req, inputSchema);
  const needsEncryption = input.llmBackup?.apiKey || input.llm?.apiKey || input.image?.apiKey || input.video?.apiKey || input.videoBackup?.apiKey || input.meta?.accessToken || input.tavilyKey || input.firecrawlKey || input.pexelsKey || input.pixabayKey || input.whatsapp?.token || input.whatsapp?.appSecret || input.whatsapp?.verifyToken || input.linkedin?.token || input.devto?.apiKey || input.blog?.token || input.webhookUrl;
  if (needsEncryption && !getAuthSecret()) throw new ApiError(400, "AUTH_SECRET is missing, so keys cannot be stored safely. Run npm run setup.", "NO_ENCRYPTION");
  const changed: string[] = [];
  if (input.llmBackup) {
    const { apiKey, clearKey, ...rest } = input.llmBackup;
    await setSetting("llmBackup", rest.provider ? rest : {});
    if (apiKey) await saveSecret("llmBackup.apiKey", apiKey);
    if (clearKey || !rest.provider) await saveSecret("llmBackup.apiKey", null);
    resetLlmFailover();
    changed.push("backup AI provider");
  }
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
    await dropOtherKey("image", "image.apiKey", rest.provider);
    await setSetting("image", rest.provider ? rest : {});
    if (apiKey) await saveSecret("image.apiKey", apiKey);
    if (clearKey) await saveSecret("image.apiKey", null);
    changed.push("image provider");
  }
  if (input.video) {
    const { apiKey, clearKey, ...rest } = input.video;
    await dropOtherKey("video", "video.apiKey", rest.provider);
    await setSetting("video", rest.provider ? rest : {});
    if (apiKey) await saveSecret("video.apiKey", apiKey);
    if (clearKey) await saveSecret("video.apiKey", null);
    changed.push("video provider");
  }
  if (input.videoBackup) {
    const { apiKey, clearKey, slot = 1, ...rest } = input.videoBackup;
    await dropOtherKey(videoSettingKey(slot), videoSecretKey(slot), rest.provider);
    await setSetting(videoSettingKey(slot), rest.provider ? rest : {});
    if (apiKey) await saveSecret(videoSecretKey(slot), apiKey);
    if (clearKey) await saveSecret(videoSecretKey(slot), null);
    changed.push(`backup video provider ${slot}`);
  }
  if (input.image || input.video || input.videoBackup) {
    // The last answer was about the old setup.
    const { freefield: _old, ...others } = await getSetting<Record<string, unknown>>("integration_tests", {});
    await setSetting("integration_tests", others);
  }
  if (input.meta) {
    const { accessToken, clearToken, ...rest } = input.meta;
    await setSetting("meta", rest);
    if (accessToken) await saveSecret("meta.accessToken", accessToken);
    if (clearToken) await saveSecret("meta.accessToken", null);
    changed.push("Meta Ads");
  }
  if (input.cmo) {
    await setSetting("cmo", input.cmo);
    changed.push("AI CMO");
  }
  if (input.publicUrl !== undefined) {
    await setSetting("publicUrl", { url: input.publicUrl.replace(/\/+$/, "") });
    changed.push("public address");
  }
  if (input.whatsapp) {
    const { token, appSecret, verifyToken, ...rest } = input.whatsapp;
    // Incoming messages find their workspace by this number, so it is recorded (and refused if taken) first.
    await saveWhatsAppNumber(rest.phoneNumberId);
    await setSetting("whatsapp", rest);
    if (token) await saveSecret("whatsapp.token", token);
    if (appSecret) await saveSecret("whatsapp.appSecret", appSecret);
    if (verifyToken) await saveSecret("whatsapp.verifyToken", verifyToken);
    changed.push("WhatsApp");
  }
  if (input.linkedin) {
    const { token, ...rest } = input.linkedin;
    await setSetting("linkedin", { author: rest.author, ...(rest.version ? { version: rest.version } : {}) });
    if (token) await saveSecret("linkedin.token", token);
    changed.push("LinkedIn");
  }
  if (input.devto) {
    await setSetting("devto", { publish: input.devto.publish });
    if (input.devto.apiKey) await saveSecret("devto.apiKey", input.devto.apiKey);
    changed.push("dev.to");
  }
  if (input.blog) {
    const { token, ...rest } = input.blog;
    await setSetting("blog", rest);
    if (token) await saveSecret("blog.githubToken", token);
    changed.push("blog");
  }
  if (input.pixabayKey !== undefined) {
    await saveSecret("stock.pixabayKey", input.pixabayKey || null);
    changed.push("Pixabay key");
  }
  if (input.pexelsKey !== undefined) {
    await saveSecret("stock.pexelsKey", input.pexelsKey || null);
    changed.push("Pexels key");
  }
  if (input.firecrawlKey !== undefined) {
    await saveSecret("search.firecrawlKey", input.firecrawlKey || null);
    changed.push("web search");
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
  if (input.voice) {
    await setSetting("voice", input.voice);
    changed.push("voice and rules");
  }
  if (input.brand) {
    await setSetting("brand", input.brand);
    changed.push("brand colors");
  }
  // Only names of what changed are logged, never the values.
  await logActivity({ action: "Changed settings", detail: changed.join(", "), actor: "user" });
  return { ok: true };
});
