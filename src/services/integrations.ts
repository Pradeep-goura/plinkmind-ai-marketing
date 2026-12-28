// The Integrations page reads this list. Status values come from real configuration and real test results.
import { searchKind } from "@/market/search";
import { bufferKey } from "@/buffer/client";
import { canvaStatus } from "@/canva/client";
import { getImageConfig, getLlmConfig, getMetaConfig, getWhatsAppConfig, getLinkedInConfig, getDevtoConfig, getBlogConfig, getPublicBaseUrl, getPublishWebhook, getSetting, getVideoConfig, getVideoSlots, LLM_PRESETS, setSetting, VIDEO_PRESETS } from "@/lib/settings";
import { findFfmpeg } from "@/media/video";

export type IntegrationStatus = "connected" | "ready" | "not_configured" | "not_built";

export type Integration = {
  id: string;
  group: string;
  name: string;
  status: IntegrationStatus;
  detail: string;
  cost: string;
  testable: boolean;
  lastTest?: { ok: boolean; message: string; at: string } | null;
};

export async function saveTestResult(id: string, ok: boolean, message: string) {
  const all = await getSetting<Record<string, unknown>>("integration_tests", {});
  await setSetting("integration_tests", { ...all, [id]: { ok, message: message.slice(0, 300), at: new Date().toISOString() } });
}

/** Every place Freefield is chosen: for pictures, for clips, or as a backup for clips. */
export async function freefieldInUse() {
  const [image, slots] = await Promise.all([getImageConfig(), getVideoSlots()]);
  return [
    ...(image.provider === "freefield" && !image.problem ? [{ kind: "image" as const, cfg: image }] : []),
    ...slots.filter((s) => s.cfg.provider === "freefield" && !s.cfg.problem).map((s) => ({ kind: "video" as const, cfg: s.cfg })),
  ];
}

export async function listIntegrations(): Promise<Integration[]> {
  const llmBackup = await getLlmConfig("backup");
  const backupPreset = llmBackup.provider ? LLM_PRESETS[llmBackup.provider] : null;
  const [llm, image, video, tavily, webhook, ffmpeg, tests, meta] = await Promise.all([
    getLlmConfig(),
    getImageConfig(),
    getVideoConfig(),
    searchKind().then((k) => k === "live"),
    getPublishWebhook(),
    findFfmpeg(),
    getSetting<Record<string, Integration["lastTest"]>>("integration_tests", {}),
    getMetaConfig(),
  ]);
  const [wa, li, publicUrl, devto, blog] = await Promise.all([getWhatsAppConfig(), getLinkedInConfig(), getPublicBaseUrl(), getDevtoConfig(), getBlogConfig()]);
  const buffer = await bufferKey();
  const canva = await canvaStatus();
  const preset = llm.provider ? LLM_PRESETS[llm.provider] : null;
  const notBuilt = (id: string, group: string, name: string, detail: string): Integration => ({ id, group, name, status: "not_built", detail, cost: "Free API access, approval or sign-in may be required", testable: false });

  return [
    {
      id: "llm",
      group: "AI text",
      name: preset ? preset.label : "AI text provider",
      status: llm.problem ? "not_configured" : tests.llm?.ok ? "connected" : "ready",
      detail: llm.problem ?? `Model: ${llm.model}. ${tests.llm?.ok ? "Connection confirmed." : "Saved, but not tested yet."}`,
      cost: preset?.cost ?? "Free options are available: Gemini, Groq, OpenRouter and Ollama.",
      testable: !llm.problem,
      lastTest: tests.llm,
    },
    {
      id: "llm-backup",
      group: "AI text",
      name: backupPreset ? `Backup: ${backupPreset.label}` : "Backup AI provider",
      status: !llmBackup.provider ? "not_configured" : llmBackup.problem ? "not_configured" : tests["llm-backup"]?.ok ? "connected" : "ready",
      detail: !llmBackup.provider ? "Optional. Takes over when the main provider is busy or down. Set it in Settings, AI provider." : llmBackup.problem ?? `Model: ${llmBackup.model}. Takes over by itself when the main provider is busy or down.`,
      cost: backupPreset?.cost ?? "Groq and Mistral have free plans that make good backups.",
      testable: Boolean(llmBackup.provider && !llmBackup.problem),
      lastTest: tests["llm-backup"],
    },
    {
      id: "image",
      group: "Images",
      name: "AI image provider",
      status: image.problem ? "not_configured" : "ready",
      detail: image.problem ?? `Provider: ${image.provider}. Model: ${image.model}. Generate an image to test it, because each test can use paid credits.`,
      cost: "Depends on the provider. Most AI image APIs charge per image.",
      testable: false,
    },
    {
      id: "image-template",
      group: "Images",
      name: "Branded image templates",
      status: "connected",
      detail: "Creates PNG graphics on this server, with no API.",
      cost: "Free",
      testable: false,
    },
    {
      id: "video-local",
      group: "Video",
      name: "Video rendering with ffmpeg",
      status: ffmpeg ? "connected" : "not_configured",
      detail: ffmpeg ? "Turns storyboards, images and your audio into MP4 files on this server." : "ffmpeg was not found. Run npm install, or set FFMPEG_PATH.",
      cost: "Free",
      testable: false,
    },
    {
      id: "video-ai",
      group: "Video",
      name: video.provider ? `AI video generation: ${VIDEO_PRESETS[video.provider].label}` : "AI video generation",
      status: video.problem ? "not_configured" : "ready",
      detail: video.problem ?? `Model: ${video.model}. Generate a clip for one scene in Video and Reels Studio to test it.`,
      cost: video.provider ? VIDEO_PRESETS[video.provider].cost : "Agnes Video 2.5 Flash (free for now) and Zhipu CogVideoX-Flash are free. Google Gemini, fal.ai and Replicate are paid.",
      testable: false,
    },
    // Freefield can be tested without using GPU time, so it gets its own line when it is in use.
    ...((await freefieldInUse()).length
      ? [{
          id: "freefield",
          group: "Video",
          name: "Freefield studio",
          status: tests.freefield?.ok ? ("connected" as const) : ("ready" as const),
          lastTest: tests.freefield,
          detail: "Makes pictures or clips with open models on a GPU you run. The test signs in and checks the chosen apps. It starts nothing.",
          cost: "Free on your own graphics card. A rented one is billed by the hour.",
          testable: true,
        }]
      : []),
    {
      id: "search",
      group: "Research",
      name: "Web search (Tavily or Firecrawl)",
      status: tavily ? "ready" : "not_configured",
      detail: tavily ? "The research agent can search the web." : "Without this, research relies on the library and pages it can read directly, and labels gaps as assumptions.",
      cost: "Free monthly allowance. Check tavily.com or firecrawl.dev for current limits.",
      testable: false,
    },
    {
      id: "webhook",
      group: "Publishing",
      name: "Publishing webhook",
      status: webhook ? "ready" : "not_configured",
      detail: webhook ? "Approved content can be sent to your automation after you confirm it." : "Send approved content to n8n, Make or Zapier, which can then post through your authorized accounts.",
      cost: "n8n can be self-hosted for free",
      testable: false,
    },
    {
      id: "meta-ads",
      group: "Ads",
      name: "Meta Ads (launch and results)",
      status: meta.problem ? "not_configured" : tests["meta-ads"]?.ok ? "connected" : "ready",
      detail: meta.problem ?? `Ad account ${meta.adAccountId}, Page ${meta.pageId}. Ads are created paused, and only go live when you confirm the budget on the Launch tab.`,
      cost: "The API is free. Ads spend money only after you select Go live, up to the daily limit in Settings.",
      testable: !meta.problem,
      lastTest: tests["meta-ads"],
    },
    {
      id: "whatsapp",
      group: "AI CMO",
      name: "WhatsApp bot (WhatsApp Cloud API)",
      status: wa.problem ? "not_configured" : tests["whatsapp"]?.ok ? "connected" : "ready",
      detail: wa.problem ?? `Talks to +${wa.ownerPhone}. Webhook address: ${publicUrl ? `${publicUrl}/api/whatsapp/webhook` : "add the public address in Settings first"}.`,
      cost: "Replies within 24 hours of your last message are free. Messages the bot starts after that need an approved template and may be charged by Meta.",
      testable: !wa.problem,
      lastTest: tests["whatsapp"],
    },
    {
      id: "instagram",
      group: "AI CMO",
      name: "Instagram publishing",
      status: !meta.accessToken || !meta.instagramUserId || !publicUrl ? "not_configured" : tests["instagram"]?.ok ? "connected" : "ready",
      detail: !meta.accessToken ? "Uses the Meta token from Meta Ads. Add it in Settings." : !meta.instagramUserId ? "Add the Instagram account ID in Settings, under Meta Ads." : !publicUrl ? "Instagram downloads posts from the app, so add its public address in Settings, under AI CMO." : `Posts to Instagram account ${meta.instagramUserId}. Up to 100 posts a day through the API.`,
      cost: "Free",
      testable: Boolean(meta.accessToken && meta.instagramUserId),
      lastTest: tests["instagram"],
    },
    {
      id: "canva",
      group: "AI CMO",
      name: "Canva editing",
      status: canva.connected ? "ready" : "not_configured",
      detail: canva.connected ? "Open a weekly post in Canva, change it and bring it back. It then waits for your approval again." : "Optional. Connect your own Canva app in Settings, AI CMO and WhatsApp. Until then, designs can be downloaded and opened in Canva by hand.",
      cost: "Uses only Canva features without a listed plan requirement. Pro elements need Canva Pro.",
      testable: false,
    },
    {
      id: "buffer",
      group: "AI CMO",
      name: "Buffer scheduling",
      status: buffer ? "ready" : "not_configured",
      detail: buffer ? "Posts you approve go into Buffer's schedule. Choose each company's channels in Settings, AI CMO and WhatsApp." : "Optional. Posts at the planned time, also when this computer is off. Add your API key in Settings, AI CMO and WhatsApp.",
      cost: "Buffer has a free plan with a limited number of channels and scheduled posts.",
      testable: false,
    },
    {
      id: "linkedin",
      group: "AI CMO",
      name: "LinkedIn publishing",
      status: li.problem ? "not_configured" : "ready",
      detail: li.problem ?? `Posts as ${li.author}. Company pages need LinkedIn's Community Management API approval; tokens last 60 days.`,
      cost: "Free",
      testable: false,
    },
    {
      id: "devto",
      group: "AI CMO",
      name: "dev.to articles",
      status: devto.problem ? "not_configured" : "ready",
      detail: devto.problem ?? `SEO articles are ${devto.publish ? "published" : "saved as drafts"} on dev.to.`,
      cost: "Free",
      testable: false,
    },
    {
      id: "blog",
      group: "AI CMO",
      name: "Blog on GitHub Pages",
      status: blog.problem ? "not_configured" : "ready",
      detail: blog.problem ?? `Articles are committed to ${blog.repo} and appear at ${blog.siteUrl}.`,
      cost: "Free",
      testable: false,
    },
    {
      id: "meta-ad-library",
      group: "Ads",
      name: "Meta Ad Library (competitor ads)",
      status: meta.accessToken ? "ready" : "not_configured",
      detail: meta.accessToken ? `Searches ads that ran in ${meta.adLibraryCountries.join(", ")}. Meta's API only lists ordinary ads that ran in the EU.` : "Uses the same Meta access token. Your Meta account must have confirmed its identity for Ad Library API access.",
      cost: "Free",
      testable: false,
    },
    notBuilt("ga4", "Analytics", "Google Analytics 4", "Not built. Export a report as CSV and import it on the Marketing Analytics page."),
    notBuilt("gsc", "Analytics", "Google Search Console", "Not built. Export performance data as CSV and import it on the Marketing Analytics page."),
    notBuilt("email", "Email", "Email marketing platform (newsletters)", "Not built. For newsletters to subscribers, use your own platform."),
  ];
}
