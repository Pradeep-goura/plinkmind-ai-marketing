// Writes ad concepts from the brand and research, then makes each one: a PNG for statics, a storyboard for videos.
import { voiceoverBrief } from "@/media/voice";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { AdLearning, AiCreator, VideoPlan } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { getImageConfig } from "@/lib/settings";
import sharp from "sharp";
import { generateAiImage } from "@/media/images";
import { findPicture } from "@/media/pictures";
import { creativeStyle, pictureLook, styleText } from "@/instagram/guide";
import { getStorage } from "@/lib/storage";
import { createFileResource } from "@/services/resources";
import { AD_PLAYBOOK, BRAND_PLAYBOOK, COPY_PLAYBOOK, DESIGN_PLAYBOOK, HOOK_PLAYBOOK, REEL_PLAYBOOK, XR_CREATIVE_PLAYBOOK } from "@/ai/playbook";
import { background } from "@/ai/compact";
import { IMAGE_PROMPT_GUIDE, imagePromptSuffix, STOCK_QUERY_GUIDE, VIDEO_PROMPT_GUIDE } from "@/media/visual-prompts";
import { getVoice, voiceBlock } from "@/cmo/voice";
import { brandLook, isOwnBrand, lessonsKey } from "./brand";
import { getSetting } from "@/lib/settings";
import { strategyText } from "@/cmo/strategy";
import { aiJson, asText } from "./ai";
import { CTA_TYPES } from "./meta";
import { renderStaticAd, STATIC_TEMPLATES, type StaticTemplate } from "./templates";
import { agentLog } from "./log";

type Project = typeof schema.adProjects.$inferSelect;
type AdRow = typeof schema.ads.$inferSelect;

export const AD_FORMATS = ["static", "meme", "video", "creator_video", "creator_photo"] as const;
export const CREATOR_FORMATS = ["creator_video", "creator_photo"];
const AI_DISCLOSURE = "The presenter in this ad is AI-generated.";

const sceneSchema = z.object({ voiceover: z.unknown().transform(asText).optional(), onScreenText: z.unknown().transform(asText), visual: z.unknown().transform(asText), aiPrompt: z.unknown().transform(asText), stockQuery: z.unknown().optional().transform((v) => asText(v).slice(0, 80) || undefined), durationSec: z.coerce.number().min(2).max(10).catch(3) });

const conceptSchema = z.object({
  format: z.enum(AD_FORMATS).catch("static"),
  template: z.unknown().transform((v) => (STATIC_TEMPLATES.includes(String(v) as StaticTemplate) ? (String(v) as StaticTemplate) : "bold")),
  persona: z.unknown().transform(asText),
  angle: z.unknown().transform(asText),
  hook: z.unknown().transform((v) => asText(v).slice(0, 120)),
  headline: z.unknown().transform((v) => asText(v).slice(0, 60)),
  primaryText: z.unknown().transform((v) => asText(v).slice(0, 600)),
  cta: z.unknown().transform((v) => (CTA_TYPES.includes(String(v).toUpperCase() as (typeof CTA_TYPES)[number]) ? String(v).toUpperCase() : "LEARN_MORE")),
  visual: z.record(z.string(), z.unknown()).catch({}).transform((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v.map(asText).join("\n") : asText(v)]))),
  imagePrompt: z.unknown().transform(asText).optional(),
  // Models often write null for a picture ad's scenes, or one broken scene; neither should sink the whole batch.
  scenes: z.preprocess((v) => {
    const good = Array.isArray(v) ? v.filter((x) => sceneSchema.safeParse(x).success).slice(0, 6) : [];
    return good.length ? good : undefined;
  }, z.array(sceneSchema).optional()),
});
/** The list of ads, also when the model sends it bare or under another name ("concepts", "adConcepts"). */
const adList = (v: unknown): unknown => {
  if (Array.isArray(v)) return v;
  if (!v || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  return Array.isArray(o.ads) ? o.ads : Object.values(o).find(Array.isArray) ?? (o.format || o.hook ? [o] : o.ads);
};
export const adBatchSchema = z.preprocess((v) => ({ ads: adList(v) }), z.object({
  ads: z.array(z.unknown()).transform((list) => list.flatMap((c) => { const r = conceptSchema.safeParse(c); return r.success ? [r.data] : []; }).slice(0, 20)).refine((list) => list.length > 0, "No usable ad concept in the answer."),
}));
const batchSchema = adBatchSchema;
export type Concept = z.infer<typeof conceptSchema>;

const FORMAT_GUIDE = `Formats and their "visual" fields:
- "static" with "template" one of:
  "bold": a big hook over brand colors or a photo. visual: {"sub": one supporting line}
  "split": before and after. visual: {"beforeLabel", "before": the problem, "afterLabel", "after": the result with the brand}
  "notes": looks like a phone notes app. visual: {"title", "items": 3 to 5 short lines separated by \\n}
  "post": a post from the brand's own account. visual: {"text": the post, under 200 characters}
- "meme" (template "meme"): visual: {"top": setup line, "bottom": punchline}. Light, on-brand humour. No real people, no copyrighted characters or meme images.
- "video": a 9:16 video of 3 to 5 scenes. "scenes": [{"onScreenText": under 8 words, "visual": what we see, "aiPrompt", "stockQuery", "durationSec": 2 to 5}]. The first scene is the hook.
- "creator_video": a 9:16 UGC-style video fronted by the AI creator named in the brief, 3 to 5 scenes. Each scene has "voiceover" (the creator's spoken line), "onScreenText" (the caption, under 8 words), "visual", "aiPrompt" (what the creator does on camera, with the product, and the camera, no text) and "durationSec".
- "creator_photo" (template "bold"): a photo of the AI creator using or showing the product. "imagePrompt" describes that photo. visual: {"sub": one line}.
Every ad also has "imagePrompt": a photo scene that suits the ad, with no text or logos in it.
AI creator rules: the creator is a fictional presenter, not a customer. They explain, demonstrate or react to the product as a host. They never claim personal results, time using it, or a before and after, and never say they are a real person.`;

/** Asks for spoken lines in plain video ads too, when a voice is chosen in Settings. */
async function voiceGuide() {
  const brief = await voiceoverBrief();
  return brief ? `\nFor "video" and "creator_video": ${brief}` : "";
}

const CRAFT = `${AD_PLAYBOOK}
${HOOK_PLAYBOOK}
${COPY_PLAYBOOK}
${BRAND_PLAYBOOK}`;
const VISUAL_CRAFT = `${DESIGN_PLAYBOOK}
${IMAGE_PROMPT_GUIDE}
${VIDEO_PROMPT_GUIDE}
${STOCK_QUERY_GUIDE}
${REEL_PLAYBOOK}`;

const RULES = `Rules:
- One clear idea per ad, a specific hook in the first words, plain language.
- Use only facts from the brand profile. No invented numbers, reviews, testimonials, customer names, awards or guarantees.
- Never present a person, AI character or quote as a real customer.
- "headline" is the line under the ad, at most 40 characters. "primaryText" is the post text above the ad, 1 to 3 short sentences.
- "cta" is one of ${CTA_TYPES.join(", ")}.`;

function learningsText(learnings: AdLearning[]) {
  if (!learnings.length) return "";
  const recent = learnings.slice(-12);
  return `\nWhat results have taught us so far. Do more of what won, avoid what lost:\n${recent.map((l) => `- ${l.kind.toUpperCase()}: ${l.summary}`).join("\n")}\n`;
}

/** What Ember shares with the CMO team: the owner's voice (for the owner's own company) and the lessons from organic posts. */
async function teamText(p: Project) {
  const lessons = await getSetting<string[]>(lessonsKey(p), []);
  return [await strategyText(p), styleText(p), isOwnBrand(p) ? voiceBlock(await getVoice()) : "", isOwnBrand(p) ? XR_CREATIVE_PLAYBOOK : "", lessons.length ? `Lessons the CMO team learned from posts:\n${lessons.slice(-10).map((l) => `- ${l}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
}

function brandText(p: Project) {
  const b = p.brand!;
  return JSON.stringify({ name: b.name, oneLiner: b.oneLiner, products: b.products, audience: b.audience, tone: b.tone, valueProps: b.valueProps, proofPoints: b.proofPoints, offers: b.offers, avoid: b.avoid, website: b.url });
}

function researchText(p: Project) {
  const r = p.research;
  if (!r) return "No research yet. Work from the brand profile.";
  return background("Market research", `Audiences: ${JSON.stringify(r.personas.map((x) => ({ name: x.name, pains: x.pains, desires: x.desires, objections: x.objections, hooks: x.hooks, underserved: x.underserved })))}
Angles: ${JSON.stringify(r.angles)}
Gaps competitors leave: ${JSON.stringify(r.gaps)}`);
}

export async function getProject(id: string) {
  const db = await getDb();
  const [p] = await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, id));
  if (!p) throw new ApiError(404, "Ads project not found.", "NOT_FOUND");
  return p;
}


/** Draws a static ad and saves it to the library. With useAiImage, a photo comes from the image provider first. */
async function renderAndSave(p: Project, ad: { id: string; template: string; format: string; hook: string; headline: string; visual: Record<string, string>; imagePrompt: string; creatorId?: string | null }, useAiImage: boolean) {
  let background: Buffer | null = null;
  let note = "";
  let bgSource = "AI";
  const creator = ad.creatorId ? p.creators.find((c) => c.id === ad.creatorId) : null;
  // A photo made earlier for this ad is reused, so editing the text never pays for a new picture.
  const savedBg = ad.visual._bg ? await readResource(ad.visual._bg) : null;
  if (savedBg) {
    background = savedBg;
  } else if (ad.format === "creator_photo") {
    // A creator photo needs a picture of the creator. The image provider draws one, in the creator's exact look.
    if (!creator) throw new Error("This ad's AI creator was deleted.");
    background = (await generateAiImage(`Photorealistic smartphone photo of a fictional person: ${creator.look}. ${ad.imagePrompt}. No text, no logos.`, 1024, 1280)).data;
  } else if (["bold", "meme"].includes(ad.template)) {
    // These designs always get a photo of their own: the AI one when it is on and works, otherwise a free photo.
    const pic = await findPicture({ prompt: ad.imagePrompt || ad.hook, width: 1024, height: 1280, xr: isOwnBrand(p), look: pictureLook(p), ai: useAiImage, index: ad.id.charCodeAt(0) });
    if (!pic.data) throw new Error(`No photo could be found for this ad, so it was not made with plain colours. ${pic.problems.join(" ")}`.trim());
    background = pic.data;
    bgSource = pic.source;
    if (useAiImage && pic.source !== "the AI image provider") note = ` The AI photo failed (${(pic.problems[0] ?? "unknown error").slice(0, 120)}), so a photo from ${pic.source} was used.`;
  }
  let bgId: string | null = null;
  if (background && !savedBg) {
    const bg = await createFileResource({ title: `${p.name} ad photo: ${ad.hook.slice(0, 50)}`, description: creator ? `AI-generated photo of ${creator.name}, a fictional presenter.` : `Background photo for an ad, from ${bgSource}.`, category: "campaign", trustLevel: "ai_draft", fileName: "ad-photo.png", data: await sharp(background).png().toBuffer(), createdBy: "ads" });
    bgId = bg.id;
  }
  const png = await renderStaticAd({
    template: ad.template as StaticTemplate,
    hook: ad.hook,
    headline: ad.headline,
    visual: ad.visual,
    brandName: p.brand?.name ?? p.name,
    primary: p.brand?.palette.primary,
    ink: p.brand?.palette.ink,
    background,
    showLogo: isOwnBrand(p),
    aiLabel: Boolean(creator),
    style: creativeStyle(p),
  });
  const resource = await createFileResource({
    title: `${p.name} ad: ${ad.hook.slice(0, 60)}`,
    description: `Ad creative (${ad.template}) made by Ember.${background ? ` Background photo from ${savedBg ? "the earlier version" : bgSource}.` : ""}${creator ? ` Shows ${creator.name}, a fictional AI-generated presenter, labelled as AI-generated.` : ""}`,
    category: "campaign",
    trustLevel: "ai_draft",
    fileName: "ad.png",
    data: png,
    createdBy: "ads",
  });
  return { resourceId: resource.id, note, bgId };
}

async function readResource(id: string) {
  const db = await getDb();
  const [r] = await db.select().from(schema.resources).where(eq(schema.resources.id, id));
  return r?.storageKey ? getStorage().read(r.storageKey).catch(() => null) : null;
}

/** A video ad becomes a normal video project, so clips, audio and rendering work as they do in Video and Reels Studio. */
async function createVideoProject(p: Project, c: Concept, creator?: AiCreator | null) {
  const db = await getDb();
  const scenes = (c.scenes?.length ? c.scenes : [{ voiceover: "", onScreenText: c.hook, visual: c.imagePrompt ?? c.hook, aiPrompt: c.imagePrompt ?? c.hook, stockQuery: undefined, durationSec: 3 }]).map((s) => ({
    durationSec: Math.round(s.durationSec),
    voiceover: s.voiceover ?? "",
    onScreenText: s.onScreenText,
    visual: s.visual,
    // The same detailed look in every prompt keeps the creator recognisable from scene to scene.
    aiPrompt: creator ? `Photorealistic vertical smartphone video. A fictional presenter: ${creator.look}. ${s.aiPrompt}` : s.aiPrompt,
    stockQuery: s.stockQuery,
  }));
  const plan: VideoPlan = {
    objective: `Ad: ${c.angle}`,
    audience: c.persona,
    concept: c.angle,
    hook: c.hook,
    scenes,
    shotList: scenes.map((s) => s.visual),
    editingInstructions: "Fast cuts. Hook in the first second. Captions on screen, because most people watch muted.",
    musicSuggestion: "",
    socialCaption: c.primaryText,
    callToAction: c.headline,
    alternativeHooks: [],
    performanceMetrics: ["Thumbstop rate", "Hold rate", "Cost per result"],
    aiDisclosure: Boolean(creator),
    brand: brandLook(p),
    style: creativeStyle(p),
  };
  const [row] = await db.insert(schema.videoProjects).values({ title: `${p.name} ad${creator ? ` with ${creator.name} (AI)` : ""}: ${c.hook.slice(0, 50)}`, brief: c.primaryText, format: "vertical", status: "planned", plan }).returning();
  return row.id;
}

async function saveConcepts(p: Project, concepts: Concept[], opts: { useAiImages: boolean; parentAdId?: string | null; creatorId?: string | null; missionId?: string | null }) {
  const db = await getDb();
  const saved: AdRow[] = [];
  for (const [i, c] of concepts.entries()) {
    await agentLog(p.id, `${c.format === "video" ? "Storyboarding" : "Drawing"} ad ${i + 1} of ${concepts.length}: "${c.hook}"`);
    const isCreator = CREATOR_FORMATS.includes(c.format);
    // Creator ads rotate through the brand's creators unless one was chosen.
    const creator = isCreator ? p.creators.find((x) => x.id === opts.creatorId) ?? p.creators[i % Math.max(1, p.creators.length)] ?? null : null;
    if (isCreator && !creator) continue;
    const template = c.format === "meme" ? "meme" : c.format === "video" || c.format === "creator_video" ? "video" : c.format === "creator_photo" ? "bold" : c.template;
    const primaryText = isCreator && !c.primaryText.includes(AI_DISCLOSURE) ? `${c.primaryText}\n\n${AI_DISCLOSURE}`.trim() : c.primaryText;
    const [row] = await db
      .insert(schema.ads)
      .values({ projectId: p.id, parentAdId: opts.parentAdId ?? null, missionId: opts.missionId ?? null, creatorId: creator?.id ?? null, format: c.format, template, persona: c.persona, angle: c.angle, hook: c.hook, headline: c.headline, primaryText, cta: c.cta, visual: c.visual, imagePrompt: c.imagePrompt ?? "", status: "draft" })
      .returning();
    try {
      if (c.format === "video" || c.format === "creator_video") {
        const videoProjectId = await createVideoProject(p, c, creator);
        saved.push((await db.update(schema.ads).set({ videoProjectId }).where(eq(schema.ads.id, row.id)).returning())[0]);
      } else {
        const { resourceId, note, bgId } = await renderAndSave(p, row, opts.useAiImages);
        saved.push((await db.update(schema.ads).set({ resourceId, error: note || null, ...(bgId ? { visual: { ...row.visual, _bg: bgId } } : {}) }).where(eq(schema.ads.id, row.id)).returning())[0]);
      }
    } catch (err) {
      saved.push((await db.update(schema.ads).set({ error: err instanceof Error ? err.message.slice(0, 300) : "Could not make this ad." }).where(eq(schema.ads.id, row.id)).returning())[0]);
    }
  }
  return saved;
}

export async function generateAds(projectId: string, opts: { count: number; formats: string[]; persona?: string; useAiImages: boolean; note?: string; creatorId?: string; missionId?: string }) {
  const p = await getProject(projectId);
  if (!p.brand) throw new ApiError(400, "Scan the brand's website first.", "NO_BRAND");
  const wantsCreators = opts.formats.some((f) => CREATOR_FORMATS.includes(f));
  if (wantsCreators && !p.creators.length) throw new ApiError(400, "Create an AI creator first, on the Creators tab.", "NO_CREATOR");
  if (opts.formats.includes("creator_photo") && (await getImageConfig()).problem) throw new ApiError(400, "Creator photo ads need an AI image provider. Add one in Settings, or choose creator videos instead.", "IMAGE_NOT_CONFIGURED");
  const chosen = opts.creatorId ? p.creators.find((c) => c.id === opts.creatorId) : null;
  const creatorBrief = wantsCreators ? `\nAI creators available: ${JSON.stringify((chosen ? [chosen] : p.creators).map((c) => ({ name: c.name, persona: c.persona, style: c.style, voice: c.voice })))}` : "";
  if (opts.useAiImages && (await getImageConfig()).problem) throw new ApiError(400, "No AI image provider is set up. Turn off AI photos, or add a provider in Settings.", "IMAGE_NOT_CONFIGURED");
  const formats = opts.formats.filter((f) => (AD_FORMATS as readonly string[]).includes(f));
  await agentLog(p.id, `Writing ${opts.count} ad concept(s): ${formats.join(", ")}${p.learnings.length ? `, using ${p.learnings.length} lesson(s) from results` : ""}`);
  const out = await aiJson({
    purpose: "ad concepts",
    schema: batchSchema,
    system: `You are an ad creative strategist working for ${p.brand!.name.slice(0, 60)}. You write many different, testable ad concepts.\n${CRAFT}\n${FORMAT_GUIDE}${await voiceGuide()}\n${VISUAL_CRAFT}\n${RULES}`,
    prompt: `Brand profile: ${brandText(p)}
${researchText(p)}
${learningsText(p.learnings)}
${await teamText(p)}
Write ${opts.count} ad concepts. Use these formats only: ${formats.join(", ")}. Spread them across formats, static templates, audiences and angles, so each ad tests something different.${opts.persona ? ` Focus on the audience "${opts.persona}".` : ""}${opts.note ? `\nExtra direction from the marketer: ${opts.note}` : ""}${creatorBrief}

Return {"ads": [{"format", "template", "persona", "angle", "hook", "headline", "primaryText", "cta", "visual": {}, "imagePrompt", "scenes"}]}.`,
  });
  const concepts = out.ads.filter((c) => formats.includes(c.format)).slice(0, opts.count);
  const saved = await saveConcepts(p, concepts, { useAiImages: opts.useAiImages, creatorId: opts.creatorId, missionId: opts.missionId });
  await agentLog(p.id, `${saved.length} new ad(s) are waiting for your review`, "done");
  await logActivity({ action: "Ads generated", detail: `${p.name}: ${saved.length} ad concepts`, actor: "ads" });
  return saved;
}

/** Takes a competitor's ad and writes our own versions of its idea. The structure is reused; the words are not. */
export async function remixAd(projectId: string, opts: { text: string; competitor?: string; count: number; useAiImages: boolean }) {
  const p = await getProject(projectId);
  if (!p.brand) throw new ApiError(400, "Scan the brand's website first.", "NO_BRAND");
  const out = await aiJson({
    purpose: "ad remix",
    schema: batchSchema,
    system: `You are an ad creative strategist. You study why a competitor's ad works and write original ads for our brand that use the same kind of idea.\n${CRAFT}\n${FORMAT_GUIDE}${await voiceGuide()}\n${VISUAL_CRAFT}\n${RULES}
- Do not copy the competitor's wording, slogans or claims. Do not mention the competitor by name.`,
    prompt: `Brand profile: ${brandText(p)}
${researchText(p)}
${styleText(p)}
Competitor ad${opts.competitor ? ` from ${opts.competitor}` : ""}:
"""${opts.text.slice(0, 2000)}"""

First work out its structure: the hook type, the emotion and the offer. Then write ${opts.count} original ads for our brand with the same structure, in different formats.
Return {"ads": [...]} as described.`,
  });
  await agentLog(p.id, `Studied the competitor ad's structure and wrote ${Math.min(out.ads.length, opts.count)} original version(s)`);
  const saved = await saveConcepts(p, out.ads.slice(0, opts.count), { useAiImages: opts.useAiImages });
  await agentLog(p.id, `${saved.length} remixed ad(s) are waiting for your review`, "done");
  await logActivity({ action: "Competitor ad remixed", detail: `${p.name}: ${saved.length} ads`, actor: "ads" });
  return saved;
}

/** Makes new versions of a winning ad. Each one changes one thing, so the next test shows what mattered. */
export async function makeVariations(adId: string, count: number, useAiImages: boolean) {
  const db = await getDb();
  const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.id, adId));
  if (!ad) throw new ApiError(404, "Ad not found.", "NOT_FOUND");
  const p = await getProject(ad.projectId);
  const m = ad.metrics;
  const out = await aiJson({
    purpose: "ad variations",
    schema: batchSchema,
    system: `You are an ad creative strategist making variations of a proven ad.\n${CRAFT}\n${FORMAT_GUIDE}${await voiceGuide()}\n${VISUAL_CRAFT}\n${RULES}`,
    prompt: `Brand profile: ${brandText(p)}
${learningsText(p.learnings)}
${styleText(p)}
This ad performed well:
${JSON.stringify({ format: ad.format, template: ad.template, persona: ad.persona, angle: ad.angle, hook: ad.hook, headline: ad.headline, primaryText: ad.primaryText, visual: ad.visual })}
${m ? `Results: ${m.impressions} impressions, CTR ${(m.ctr * 100).toFixed(2)}%${m.roas ? `, ROAS ${m.roas}` : ""}${m.cpa ? `, cost per result ${m.cpa}` : ""}${m.thumbstop ? `, thumbstop ${(m.thumbstop * 100).toFixed(0)}%` : ""}.` : ""}

Write ${count} variations. Keep the winning angle and audience. Change exactly one thing in each, and vary which thing: the hook wording, the format or template, the visual, or the call to action.
Return {"ads": [...]} as described.`,
  });
  await agentLog(p.id, `Making ${count} variation(s) of "${ad.hook}", each changing one thing`);
  const saved = await saveConcepts(p, out.ads.slice(0, count), { useAiImages, parentAdId: ad.id, creatorId: ad.creatorId });
  await agentLog(p.id, `${saved.length} variation(s) ready for review`, "done");
  await logActivity({ action: "Winner variations made", detail: `${saved.length} variations of "${ad.hook.slice(0, 60)}"`, actor: "ads" });
  return saved;
}

/** Re-draws a static ad after its text was edited. */
export async function rerenderAd(adId: string, useAiImage: boolean) {
  const db = await getDb();
  const [ad] = await db.select().from(schema.ads).where(eq(schema.ads.id, adId));
  if (!ad) throw new ApiError(404, "Ad not found.", "NOT_FOUND");
  if (ad.format === "video" || ad.format === "creator_video") throw new ApiError(400, "Video ads are edited and rendered in Video and Reels Studio.", "VALIDATION");
  const p = await getProject(ad.projectId);
  // Asking for a new AI photo drops the saved one.
  const visual = useAiImage ? Object.fromEntries(Object.entries(ad.visual).filter(([k]) => k !== "_bg")) : ad.visual;
  const { resourceId, note, bgId } = await renderAndSave(p, { ...ad, visual }, useAiImage);
  return (await db.update(schema.ads).set({ resourceId, error: note || null, visual: bgId ? { ...visual, _bg: bgId } : visual, updatedAt: new Date() }).where(eq(schema.ads.id, ad.id)).returning())[0];
}

/** A video ad is ready once its video project has been rendered. */
export async function syncVideoAds(projectId: string) {
  const db = await getDb();
  const rows = await db.select().from(schema.ads).where(and(eq(schema.ads.projectId, projectId), inArray(schema.ads.format, ["video", "creator_video"])));
  const ids = rows.map((r) => r.videoProjectId).filter(Boolean) as string[];
  if (!ids.length) return;
  const videos = await db.select({ id: schema.videoProjects.id, out: schema.videoProjects.outputResourceId }).from(schema.videoProjects).where(inArray(schema.videoProjects.id, ids));
  for (const r of rows) {
    const v = videos.find((x) => x.id === r.videoProjectId);
    if (v?.out && v.out !== r.resourceId) await db.update(schema.ads).set({ resourceId: v.out, updatedAt: new Date() }).where(eq(schema.ads.id, r.id));
  }
}
