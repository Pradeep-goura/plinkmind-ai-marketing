// What a workspace has set up so far, for the setup checklist. Each item says only whether it is done and where
// to set it up. Key values are read to decide, and never returned.
import { count } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { bufferKey } from "@/buffer/client";
import { getStrategy, strategyCompany } from "@/cmo/strategy";
import { getVoice } from "@/cmo/voice";
import {
  getBlogConfig,
  getDevtoConfig,
  getImageConfig,
  getLinkedInConfig,
  getLlmConfig,
  getMetaConfig,
  getPexelsKey,
  getPixabayKey,
  getPublishWebhook,
  getSecret,
  getSetting,
  getVideoConfig,
  getWhatsAppConfig,
} from "@/lib/settings";
import { currentWorkspace } from "@/workspace/context";

export type SetupItemId = "company" | "ai" | "images" | "video" | "stock" | "voice" | "strategy" | "publishing" | "whatsapp";

export type SetupItem = {
  id: SetupItemId;
  label: string;
  done: boolean;
  required: boolean;
  /** The Settings panel or page where it is set up. */
  href: string;
  /** Done only because of the server's own settings (.env.local). Only ever true in the owner's workspace. */
  fromServer: boolean;
};

type Check = { done: boolean; savedHere: boolean };

const any = async (...checks: Promise<unknown>[]) => (await Promise.all(checks)).some(Boolean);

/** The checklist for the workspace this code runs in. */
export async function setupChecklist(): Promise<SetupItem[]> {
  const ws = currentWorkspace();
  const db = await getDb();

  const company = async (): Promise<Check> => {
    const [row] = await db.select({ n: count() }).from(schema.adProjects);
    const companies = Number(row?.n ?? 0);
    // The owner's work is Plinkmind's until another company is added, so the owner always has one.
    return { done: ws.owner || companies > 0, savedHere: companies > 0 };
  };
  const ai = async (): Promise<Check> => {
    const llm = await getLlmConfig();
    return { done: Boolean(llm.provider) && !llm.problem, savedHere: !llm.fromEnv };
  };
  const images = async (): Promise<Check> => {
    const image = await getImageConfig();
    const saved = await getSetting<{ provider?: string }>("image", {});
    return { done: Boolean(image.provider) && !image.problem, savedHere: Boolean(saved.provider) };
  };
  const video = async (): Promise<Check> => {
    const v = await getVideoConfig();
    const saved = await getSetting<{ provider?: string }>("video", {});
    return { done: Boolean(v.provider) && !v.problem, savedHere: Boolean(saved.provider) && Boolean(await getSecret("video.apiKey")) };
  };
  const stock = async (): Promise<Check> => ({
    done: await any(getPexelsKey(), getPixabayKey()),
    savedHere: await any(getSecret("stock.pexelsKey"), getSecret("stock.pixabayKey")),
  });
  const voice = async (): Promise<Check> => {
    const v = await getVoice();
    return { done: Boolean(v.business.trim() || v.offer.trim()), savedHere: true };
  };
  const strategy = async (): Promise<Check> => ({ done: Boolean(await getStrategy(await strategyCompany())), savedHere: true });
  const publishing = async (): Promise<Check> => {
    const [meta, linkedin, devto, blog] = await Promise.all([getMetaConfig(), getLinkedInConfig(), getDevtoConfig(), getBlogConfig()]);
    const done = !meta.problem || !linkedin.problem || !devto.problem || !blog.problem || (await any(getPublishWebhook(), bufferKey()));
    const savedHere = await any(...["meta.accessToken", "linkedin.token", "devto.apiKey", "blog.githubToken", "publish.webhookUrl", "buffer.apiKey"].map((k) => getSecret(k)));
    return { done, savedHere };
  };
  const whatsapp = async (): Promise<Check> => {
    const w = await getWhatsAppConfig();
    return { done: !w.problem, savedHere: Boolean(await getSecret("whatsapp.token")) };
  };

  const items: [SetupItemId, string, boolean, string, () => Promise<Check>][] = [
    ["company", "Add your company, so the team knows your brand", true, "/cmo?tab=ads", company],
    ["ai", "Connect an AI provider", true, "/settings?tab=ai", ai],
    ["images", "Connect an AI image provider", false, "/settings?tab=media", images],
    ["video", "Connect an AI video provider", false, "/settings?tab=media", video],
    ["stock", "Add a free stock video key (Pexels or Pixabay)", false, "/settings?tab=media", stock],
    ["voice", "Describe your business, voice and rules", false, "/settings?tab=cmo", voice],
    ["strategy", "Give your own marketing strategy, if you have one", false, "/cmo?open=strategy", strategy],
    ["publishing", "Connect a place to publish (Buffer, Meta, LinkedIn, dev.to, a blog or a webhook)", false, "/settings?tab=cmo", publishing],
    ["whatsapp", "Connect the WhatsApp bot", false, "/settings?tab=cmo", whatsapp],
  ];
  return Promise.all(
    items.map(async ([id, label, required, href, check]) => {
      const { done, savedHere } = await check();
      return { id, label, done, required, href, fromServer: ws.owner && done && !savedHere };
    }),
  );
}

/** True when every required item is done. */
export const requiredDone = (items: SetupItem[]) => items.every((i) => !i.required || i.done);
