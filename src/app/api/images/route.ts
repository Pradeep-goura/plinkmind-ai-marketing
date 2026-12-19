import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getImageConfig, getSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { OWN_SITE } from "@/ads/brand";
import { currentWorkspace } from "@/workspace/context";
import { generateAiImage } from "@/media/images";
import { CREATIVE_SIZES, renderCreative } from "@/media/template-creative";
import { createFileResource, listResources } from "@/services/resources";

export const GET = route(async () => {
  const [all, cfg] = await Promise.all([listResources({}), getImageConfig()]);
  // The Plinkmind logo and website are only offered in the owner's workspace.
  const own = currentWorkspace().owner;
  return { images: all.filter((r) => r.mimeType?.startsWith("image/")), sizes: CREATIVE_SIZES, aiProblem: cfg.problem, own, defaults: { footer: own ? OWN_SITE : "", showLogo: own } };
});

const sizeEnum = z.enum(Object.keys(CREATIVE_SIZES) as [string, ...string[]]);

const inputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("template"),
    title: z.string().trim().max(200).optional(),
    heading: z.string().trim().min(1, "Enter the main text.").max(200),
    body: z.string().trim().max(500).default(""),
    footer: z.string().trim().max(80).default(""),
    size: sizeEnum,
    showLogo: z.boolean().default(true),
    backgroundResourceId: z.string().uuid().nullish(),
    campaignId: z.string().uuid().nullish(),
  }),
  z.object({
    action: z.literal("generate"),
    title: z.string().trim().max(200).optional(),
    prompt: z.string().trim().min(5, "Describe the image.").max(4000),
    size: sizeEnum,
    campaignId: z.string().uuid().nullish(),
  }),
]);

export const POST = route(async (req) => {
  rateLimit("images", 30, 60000);
  const input = await parseBody(req, inputSchema);
  const { width, height } = CREATIVE_SIZES[input.size];
  if (input.action === "template") {
    const db = await getDb();
    const brand = await getSetting<{ primary?: string; ink?: string }>("brand", {});
    let background: Buffer | null = null;
    if (input.backgroundResourceId) {
      const [bg] = await db.select().from(schema.resources).where(eq(schema.resources.id, input.backgroundResourceId));
      if (!bg?.storageKey || !bg.mimeType?.startsWith("image/")) throw new ApiError(400, "Choose an image from the library as the background.", "VALIDATION");
      background = await getStorage().read(bg.storageKey);
    }
    const data = await renderCreative({ width, height, heading: input.heading, body: input.body, footer: input.footer, background, primaryColor: brand.primary, inkColor: brand.ink, showLogo: input.showLogo && currentWorkspace().owner });
    return createFileResource({ title: input.title || input.heading.slice(0, 80), description: "Branded template image made on this server.", category: "content", trustLevel: "ai_draft", fileName: "creative.png", data, campaignId: input.campaignId, createdBy: "template" });
  }
  const image = await generateAiImage(input.prompt, width, height);
  return createFileResource({ title: input.title || input.prompt.slice(0, 80), description: `AI image. Prompt: ${input.prompt}`.slice(0, 1000), category: "content", trustLevel: "ai_draft", fileName: `generated.${image.extension}`, data: image.data, campaignId: input.campaignId, createdBy: "image-provider" });
});
