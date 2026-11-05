// The Integrations page reads this list. Status values come from real configuration and real test results.
import { getImageConfig, getLlmConfig, getPublishWebhook, getSetting, getTavilyKey, LLM_PRESETS, setSetting } from "@/lib/settings";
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
  const [llm, image, tavily, webhook, ffmpeg, tests] = await Promise.all([
    getLlmConfig(),
    getImageConfig(),
    getTavilyKey(),
    getPublishWebhook(),
    findFfmpeg(),
    getSetting<Record<string, Integration["lastTest"]>>("integration_tests", {}),
  ]);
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
    notBuilt("video-ai", "Video", "AI video generation", "No provider is connected. Rendering uses ffmpeg. The renderer in src/media/video.ts is where a provider can be added."),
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
    notBuilt("instagram", "Publishing", "Instagram direct publishing", "Not built. Needs Meta's official API and app review. Use the webhook, or publish manually and record the link."),
    notBuilt("linkedin", "Publishing", "LinkedIn direct publishing", "Not built. Needs LinkedIn's official API and app approval. Use the webhook, or publish manually and record the link."),
    notBuilt("ga4", "Analytics", "Google Analytics 4", "Not built. Export a report as CSV and import it on the Marketing Analytics page."),
    notBuilt("gsc", "Analytics", "Google Search Console", "Not built. Export performance data as CSV and import it on the Marketing Analytics page."),
    notBuilt("email", "Email", "Email marketing platform", "Not built. Emails can be written and exported. Send them from your own platform to people who gave permission."),
  ];
}
