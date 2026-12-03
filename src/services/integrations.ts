// The Integrations page reads this list. Status values come from real configuration and real test results.
import { getMailConfig } from "@/growth/config";
import { getImageConfig, getLlmConfig, getMetaConfig, getWhatsAppConfig, getLinkedInConfig, getDevtoConfig, getBlogConfig, getPublicBaseUrl, getPublishWebhook, getSetting, getTavilyKey, getVideoConfig, LLM_PRESETS, setSetting, VIDEO_PRESETS } from "@/lib/settings";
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

export async function listIntegrations(): Promise<Integration[]> {
  const llmBackup = await getLlmConfig("backup");
  const backupPreset = llmBackup.provider ? LLM_PRESETS[llmBackup.provider] : null;
  const [llm, image, video, tavily, webhook, ffmpeg, tests, meta] = await Promise.all([
    getLlmConfig(),
    getImageConfig(),
    getVideoConfig(),
    getTavilyKey(),
    getPublishWebhook(),
    findFfmpeg(),
    getSetting<Record<string, Integration["lastTest"]>>("integration_tests", {}),
    getMetaConfig(),
  ]);
  const [wa, li, publicUrl, mail, devto, blog] = await Promise.all([getWhatsAppConfig(), getLinkedInConfig(), getPublicBaseUrl(), getMailConfig(), getDevtoConfig(), getBlogConfig()]);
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
    {
      id: "search",
      group: "Research",
      name: "Web search (Tavily)",
      status: tavily ? "ready" : "not_configured",
      detail: tavily ? "The research agent can search the web." : "Without this, research relies on the library and pages it can read directly, and labels gaps as assumptions.",
      cost: "Free monthly allowance. Check tavily.com for current limits.",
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
      detail: meta.problem ?? `Ad account ${meta.adAccountId}, Page ${meta.pageId}. Ads are created paused, and only go live when you confirm the budget in Ads Studio.`,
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
      id: "outreach-mail",
      group: "Leads and Outreach",
      name: "Your mailbox (SMTP and IMAP)",
      status: mail.problem ? "not_configured" : "ready",
      detail: mail.problem ?? `Sends outreach from ${mail.fromEmail} and reads replies from ${mail.imap.host || "the inbox"}. Test it on the Leads and Outreach page, under Setup.`,
      cost: "Free with your own mailbox. Gmail allows about 500 emails a day; the team's daily limit keeps far below that.",
      testable: false,
    },
    {
      id: "openstreetmap",
      group: "Leads and Outreach",
      name: "OpenStreetMap (local businesses)",
      status: "connected",
      detail: "Finds named local businesses by place and category. No key needed; please keep runs modest, as it is a free community service.",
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
    notBuilt("email", "Email", "Email marketing platform (newsletters)", "Not built. One-to-one outreach goes from your own mailbox through Leads and Outreach. For newsletters to subscribers, use your own platform."),
  ];
}
