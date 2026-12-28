// The AI CMO's team. Each agent is one focused AI call with its own role and a checked JSON answer.
// The Strategist plans, the Copywriter writes, Ember makes the ads, the Reviewer sends work back, the Analyst
// learns from results, and the Concierge talks to the owner on WhatsApp.
import { voiceoverBrief } from "@/media/voice";
import { desc, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { CmoChannel, CmoFormat, CmoPlan, CmoPlanAd } from "@/db/schema";
import { getSetting } from "@/lib/settings";
import { aiJson, asList, asText } from "@/ads/ai";
import { AGENT_NAME } from "@/ads/agent-name";
import { ANALYST_PLAYBOOK, BRAND_PLAYBOOK, CAROUSEL_PLAYBOOK, COPY_PLAYBOOK, COPY_REVIEW_CHECKS, DESIGN_PLAYBOOK, DESIGN_REVIEW_CHECKS, HOOK_PLAYBOOK, REEL_PLAYBOOK, SEARCH_PLAYBOOK, STRATEGY_PLAYBOOK, XR_CREATIVE_PLAYBOOK } from "@/ai/playbook";
import { brandLook, isOwnBrand, lessonsKey } from "@/ads/brand";
import { strategyText } from "./strategy";
import { getVoice, voiceBlock } from "./voice";
import { any, list, rows, text } from "./weekly/shape";
import { fitDays } from "./weekly/week";
import { IMAGE_PROMPT_GUIDE, STOCK_QUERY_GUIDE, VIDEO_PROMPT_GUIDE } from "@/media/visual-prompts";
import { currentWorkspace } from "@/workspace/context";
import { background } from "@/ai/compact";
import { skillText } from "@/ai/skills";
import { roboticPhrases } from "@/ai/human";
import { tidyTest } from "@/market/ab";
import { styleText } from "@/instagram/guide";
import { contactSheet } from "@/instagram/read";

export const TEAM = {
  cmo: "CMO",
  strategist: "Strategist",
  copywriter: "Copywriter",
  reviewer: "Reviewer",
  designer: "Designer",
  ember: AGENT_NAME,
  producer: "Reel producer",
  publisher: "Publisher",
  analyst: "Analyst",
  concierge: "WhatsApp concierge",
} as const;

/**
 * The brand workspace a goal uses: the one chosen for it, or the owner's own, so older goals never pick up another
 * company. Outside the owner's workspace nothing is Plinkmind, so the newest company with a brand profile is used.
 */
export async function brandProject(adProjectId?: string | null) {
  const db = await getDb();
  const [chosen] = adProjectId ? await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, adProjectId)) : [];
  if (chosen) return chosen;
  const all = await db.select().from(schema.adProjects).where(isNotNull(schema.adProjects.brand)).orderBy(desc(schema.adProjects.createdAt));
  if (!currentWorkspace().owner) return all[0] ?? null;
  return all.find(isOwnBrand) ?? null;
}

/**
 * What the whole team knows, Ember included: the owner's voice, the brand scan, Ember's market research,
 * the company files in the library, and lessons from past posts and ads. The voice and the files describe the
 * owner's own company, so they are left out when the goal is for another one.
 */
export async function companyContext(adProjectId?: string | null) {
  const db = await getDb();
  const project = await brandProject(adProjectId);
  const own = isOwnBrand(project);
  const files = !own ? [] : await db
    .select({ title: schema.resources.title, description: schema.resources.description, text: schema.resources.textContent })
    .from(schema.resources)
    .where(inArray(schema.resources.category, ["company", "brand"]))
    .orderBy(desc(schema.resources.updatedAt))
    .limit(8);
  const learnings = await getSetting<string[]>(lessonsKey(project), []);
  const voice = own ? voiceBlock(await getVoice()) : "";
  const b = project?.brand;
  const r = project?.research;
  const adLessons = (project?.learnings ?? []).slice(-8);
  return [
    own ? XR_CREATIVE_PLAYBOOK : currentWorkspace().owner ? `This work is for ${brandLook(project).name} (${brandLook(project).site}), not for Plinkmind. Never mention Plinkmind, its products or its website.` : `This work is for ${brandLook(project).name}${brandLook(project).site ? ` (${brandLook(project).site})` : ""}.`,
    await strategyText(project),
    voice,
    styleText(project),
    b ? `Brand profile from the website: ${JSON.stringify({ name: b.name, oneLiner: b.oneLiner, products: b.products, audience: b.audience, tone: b.tone, valueProps: b.valueProps, proofPoints: b.proofPoints, offers: b.offers, avoid: b.avoid, website: b.url })}` : "No brand scan yet. Use the company rules and files below.",
    r
      ? background(`${AGENT_NAME}'s market research (use it, it is the team's edge)`, `Competitors: ${r.competitors.map((c) => `${c.name}${c.positioning ? ` (${c.positioning})` : ""}`).join("; ") || "unknown"}
Audiences: ${JSON.stringify(r.personas.map((p) => ({ name: p.name, pains: p.pains.slice(0, 3), desires: p.desires.slice(0, 3), objections: p.objections.slice(0, 3), underserved: Boolean(p.underserved) })))}
Angles: ${r.angles.slice(0, 8).map((a) => `${a.name}: ${a.why}`).join("; ")}
What competitors do not say: ${r.gaps.join("; ")}${r.swot ? `
Our strengths: ${r.swot.strengths.join("; ")}
Our weaknesses: ${r.swot.weaknesses.join("; ")}
Opportunities: ${r.swot.opportunities.join("; ")}` : ""}${r.marketing ? `
What our marketing lacks: ${r.marketing.lacking.map((l) => `${l.what} (${l.fix})`).join("; ")}
Fix first: ${r.marketing.fixFirst}` : ""}${r.campaigns?.length ? `
Campaigns that work in this field (learn the method, do not copy): ${r.campaigns.map((c) => `${c.what}: ${c.why}`).join("; ")}` : ""}`)
      : "",
    files.length ? background("Company files", files.map((f) => `- ${f.title}: ${f.description} ${f.text.slice(0, 600)}`).join("\n")) : "",
    learnings.length ? `Lessons from earlier missions (use them):\n${learnings.slice(-12).map((l) => `- ${l}`).join("\n")}` : "",
    adLessons.length ? `Lessons from ad results:\n${adLessons.map((l) => `- ${l.kind.toUpperCase()}: ${l.summary}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const strategySchema = z.object({
  diagnosis: text,
  positioning: text,
  bigIdea: text,
  keyMessages: list,
  audiences: rows({ name: text, pain: text, message: text }, "name", 4),
  competitorGaps: list,
  funnel: rows({ stage: text, goal: text, content: text }, "stage", 5),
  roadmap: rows({ when: text, focus: text }, "focus", 8),
  experiments: list,
  budgetAdvice: text,
});

const adPlanSchema = z.object({
  format: z.unknown().transform((v): CmoPlanAd["format"] => (/video|reel/i.test(String(v)) ? "video" : /meme/i.test(String(v)) ? "meme" : "static")),
  persona: text,
  angle: text,
  hook: text,
  brief: text,
});

/** The company a plan is for. Older plans do not say, and were all for the owner's own. */
export const brandOf = (plan?: CmoPlan | null) => plan?.brand ?? brandLook(null);

const planSchema = z.object({
  strategy: strategySchema.nullish().catch(null),
  ads: z.array(adPlanSchema).max(12).nullish().catch([]),
  summary: z.unknown().transform(asText),
  objective: any().transform(asText),
  audience: any().transform(asText),
  pillars: any().transform(asList),
  kpis: any().transform(asList),
  needs: any().transform(asList),
  abTest: z.object({ question: text, difference: text }).nullish().catch(null),
  posts: z
    .array(
      z.object({
        title: z.unknown().transform(asText),
        format: z.unknown().transform((v): CmoFormat => {
          const f = String(v).toLowerCase();
          if (f.includes("reel") || f.includes("video")) return "reel";
          if (f.includes("story") || f.includes("stories")) return "story";
          if (f.includes("carousel") || f.includes("slides")) return "carousel";
          if (f.includes("article") || f.includes("blog") || f.includes("seo")) return "article";
          return "image";
        }),
        channels: any().transform((v) => asList(v).map((c) => c.toLowerCase().replace(/[^a-z]/g, "")).map((c) => (c === "githubpages" ? "blog" : c)).filter((c): c is CmoChannel => ["instagram", "linkedin", "devto", "blog"].includes(c))),
        day: z.coerce.number().int().min(0).max(30).catch(0),
        time: any().transform((v) => (/^\d{1,2}:\d{2}$/.test(asText(v)) ? asText(v).padStart(5, "0") : "18:00")),
        pillar: any().transform(asText),
        brief: z.unknown().transform(asText),
        hook: text,
        angle: text,
        cta: text,
        landingUrl: text,
        test: z.unknown().optional().transform((v) => (/^[ab]$/i.test(asText(v).trim()) ? (asText(v).trim().toUpperCase() as "A" | "B") : undefined)),
      }),
    )
    .max(14)
    .default([]),
}).refine((p) => p.posts.length + (p.ads?.length ?? 0) > 0, "The plan needs at least one post or ad.");

export async function strategistPlan(opts: { goal: string; feedback?: string | null; channels: string[]; maxPosts: number; maxAds?: number; adProjectId?: string | null; previous?: CmoPlan | null; today: string; weekly?: { context: string; days: number[] } | null }): Promise<CmoPlan> {
  const maxAds = opts.maxAds ?? 0;
  const brand = brandLook(await brandProject(opts.adProjectId));
  const out = await aiJson({
    purpose: "CMO plan",
    temperature: 0.6,
    schema: planSchema,
    system: `You are the Chief Marketing Officer of ${brand.name}, leading a team of AI agents. You turn a goal into a full marketing strategy, then into a concrete plan of posts${maxAds ? " and ads" : ""} your team makes without help.
${STRATEGY_PLAYBOOK}
${BRAND_PLAYBOOK}
${HOOK_PLAYBOOK}
${skillText(opts.goal)}
Rules:
- When the owner's own marketing strategy is given below, "strategy" is that strategy worked out for this goal, not a new one. Name anything you had to add in "summary".
- The goal comes first. If it names what to make or how many ("one reel", "5 memes"), plan exactly that and nothing else. Otherwise choose the smallest set that reaches the goal.
- Only these channels exist: ${opts.channels.join(", ")}. Instagram suits reels, stories, carousels and visual posts; LinkedIn suits B2B proof, carousels, explainers and thought leadership; "devto" (dev.to) and "blog" (the company blog) take SEO articles only.
- Formats: "image" (one designed picture with a short line of text), "reel" (a 10 to 20 second vertical video made of 3 to 5 scenes with moving pictures and captions), "story" (one vertical picture for Instagram stories, morning or evening, light and timely)${opts.channels.some((c) => c === "instagram" || c === "linkedin") ? ', "carousel" (3 to 6 slides that teach or list something, saved and shared a lot)' : ""}${opts.channels.some((c) => c === "devto" || c === "blog") ? ', "article" (an 800 to 1400 word SEO article answering a question the audience searches for, with a cover picture; channels devto and/or blog, optionally linkedin to announce it)' : ""}.
- Mix the formats when the channels allow it. Articles only go to devto, blog and linkedin; stories only to instagram.
${maxAds ? `- "ads" are made by ${AGENT_NAME}, the ads agent: "static" (a designed picture ad), "meme", or "video" (a 9:16 video ad, rendered to a finished file). At most ${maxAds}, each testing a different audience or angle, carrying the same big idea as the posts. Include at least one video when the goal does not say otherwise. Leave "ads" empty when the goal is only about organic posts.` : '- Leave "ads" empty.'}
- Each "brief" is a real creative brief: the exact hook line, what the viewer sees, the single point it makes, the support for it, and the call to action. A copywriter must be able to start without asking anything.
- At most ${opts.maxPosts} posts. Spread them over days (day 0 is the first day), at good local times ("HH:MM", 24-hour).
- When the plan has two or more posts of the same format, make two of them one A/B test: the same topic, format and channel, differing in one thing only, such as the opening line. Mark them "test": "A" and "B" and fill "abTest". Never add a post only for the test, and leave "abTest" null when the goal names fewer posts.
- "needs" lists what only a human can give that would clearly improve the work, such as real product photos, a demo video or a client permission. Ask for at most 3 things. The team proceeds without them.
- The team never spends money. "budgetAdvice" is a suggestion for the owner: whether to boost anything, what to test first with a small amount, and when to stop.
- No fake engagement, no invented claims, numbers, clients or results. If a KPI has no baseline, say the first week sets it.`,
    prompt: `Today: ${opts.today}
Goal from the owner: ${opts.goal}
${opts.feedback ? `The owner asked for these changes to the last plan: ${opts.feedback}\nLast plan: ${JSON.stringify(opts.previous)}` : ""}

${opts.weekly ? `${opts.weekly.context}\n` : ""}
${await companyContext(opts.adProjectId)}

Return JSON: {"strategy": {"diagnosis": the one barrier to remove, "positioning": one sentence, "bigIdea": one line, "keyMessages": [3 to 5], "audiences": [{"name", "pain", "message"}], "competitorGaps": [], "funnel": [{"stage": "Reach"|"Trust"|"Action", "goal", "content": which posts and ads do this job}], "roadmap": [{"when": "Week 1", "focus"}] (4 entries, continuing after this plan), "experiments": [2 or 3], "budgetAdvice"},
"summary": 2 to 3 sentences for the owner, "objective", "audience", "pillars": [], "kpis": [], "needs": [], "abTest": {"question": what the test answers, "difference": the one thing that differs} or null, "posts": [{"title", "test": "A"|"B"|"", "format": "image"|"reel"|"story"|"carousel"|"article", "channels": [], "day", "time", "pillar", "brief": the creative brief${opts.weekly ? ', "hook", "angle", "cta", "landingUrl"' : ""}}], "ads": [{"format": "static"|"meme"|"video", "persona", "angle", "hook", "brief"}]}`,
  });
  const posts = opts.weekly ? fitDays(out.posts.slice(0, opts.maxPosts), opts.weekly.days[0]) : out.posts.slice(0, opts.maxPosts).map(({ hook, angle, cta, landingUrl, ...p }) => p);
  const ready = posts
    .map((p, i) => ({ ...p, ref: `P${i + 1}`, channels: fitChannels(p.format, p.channels, opts.channels as CmoChannel[]) }))
    .map((p) => (p.channels.length ? p : { ...p, format: "image" as CmoFormat, channels: fitChannels("image", [], opts.channels as CmoChannel[]) }))
    .filter((p) => p.channels.length);
  return {
    ...out,
    strategy: out.strategy ?? null,
    ads: (out.ads ?? []).slice(0, maxAds).map((a, i) => ({ ...a, ref: `A${i + 1}` })),
    adProjectId: opts.adProjectId ?? null,
    brand,
    needs: out.needs.slice(0, 3),
    ...tidyTest(ready, out.abTest),
  };
}

/** Channels a format can go to. An article never goes to Instagram; a story only goes there. */
const FORMAT_CHANNELS: Record<CmoFormat, CmoChannel[]> = {
  image: ["instagram", "linkedin"],
  reel: ["instagram", "linkedin"],
  carousel: ["instagram", "linkedin"],
  story: ["instagram"],
  article: ["devto", "blog", "linkedin"],
};

export function fitChannels(format: CmoFormat, wanted: CmoChannel[], available: CmoChannel[]): CmoChannel[] {
  const allowed = FORMAT_CHANNELS[format].filter((c) => available.includes(c));
  const picked = wanted.filter((c) => allowed.includes(c));
  return picked.length ? picked : allowed;
}

/** Instagram takes at most 5 hashtags on a post or reel since December 2025, and LinkedIn posts get 5 too. */
export const MAX_HASHTAGS = 5;

const draftSchema = z.object({
  caption: z.unknown().transform((v) => asText(v).slice(0, 2000)),
  linkedinText: z.unknown().transform((v) => asText(v).slice(0, 2800)),
  hashtags: z.unknown().transform((v) => asList(v).map((h) => h.replace(/^#+/, "").replace(/\s+/g, "")).filter(Boolean).slice(0, MAX_HASHTAGS)),
  onImageText: z.unknown().transform((v) => asText(v).slice(0, 80)),
  imagePrompt: z.unknown().transform(asText),
  stockQuery: z.unknown().optional().transform((v) => asText(v).slice(0, 80) || undefined),
  scenes: z
    .array(
      z.object({
        onScreenText: z.unknown().transform((v) => asText(v).slice(0, 70)),
        voiceover: z.unknown().optional().transform((v) => asText(v).slice(0, 300)),
        aiPrompt: z.unknown().transform(asText),
        stockQuery: z.unknown().optional().transform((v) => asText(v).slice(0, 80) || undefined),
        durationSec: z.coerce.number().min(2).max(6).catch(3),
      }),
    )
    .max(6)
    .optional(),
  slides: z.array(z.object({ heading: z.unknown().transform((v) => asText(v).slice(0, 90)), body: z.unknown().transform((v) => asText(v).slice(0, 220)) })).max(8).optional(),
  article: z
    .object({
      title: z.unknown().transform((v) => asText(v).slice(0, 120)),
      description: z.unknown().transform((v) => asText(v).slice(0, 160)),
      body: z.unknown().transform((v) => asText(v).slice(0, 20000)),
      tags: z.unknown().transform((v) => asList(v).map((t) => t.replace(/^#/, "")).slice(0, 6)),
    })
    .optional(),
});
export type Draft = z.infer<typeof draftSchema>;

export async function copywriterDraft(opts: { post: { title: string; format: string; channels: string[]; brief: string; pillar: string }; plan: CmoPlan; notes?: string | null; previous?: Draft | null }): Promise<Draft> {
  const voiceover = opts.post.format === "reel" ? await voiceoverBrief() : null;
  return aiJson({
    purpose: "CMO copywriting",
    temperature: 0.8,
    schema: draftSchema,
    system: `You are the Copywriter on ${brandOf(opts.plan).name}'s AI marketing team. You write social posts that stop the scroll and earn real engagement.
${HOOK_PLAYBOOK}
${COPY_PLAYBOOK}${opts.post.format === "reel" ? `\n${REEL_PLAYBOOK}` : ""}${opts.post.format === "carousel" ? `\n${CAROUSEL_PLAYBOOK}` : ""}${opts.post.format === "article" ? `\n${SEARCH_PLAYBOOK}` : ""}
${BRAND_PLAYBOOK}
${DESIGN_PLAYBOOK}
Platform rules:
- Instagram "caption": a strong first line (the hook, inside the first 125 characters, because the rest is hidden behind "more"), short paragraphs, one clear call to action (visit ${brandOf(opts.plan).site}, comment, save or share). Emojis sparingly.
- LinkedIn "linkedinText": professional and specific, 600 to 1300 characters, a hook in the first 210 characters, a short story or insight, a call to action.
- "hashtags": 3 to 5 without the # sign, never more: specific ones this buyer follows, from this company's own field.
- "onImageText": at most 8 words shown on the picture or first frame.
- "onImageText" and each scene's "onScreenText" must work on their own as a scroll-stopping line: a question, a bold claim the brand can back, or a before/after. No vague slogans.
- For a reel, "scenes": 3 to 5 scenes of 3 to 5 seconds; the first one is the hook, the last one shows the call to action.${voiceover ? ` ${voiceover}` : ""}
- For a story, "onImageText" is the whole message (at most 10 words) and "caption" can stay short; stories have no caption on Instagram.
- For a carousel, "slides": 3 to 6 slides; slide 1 is the hook ("heading" only), the middle slides each teach one point ("heading" plus one or two sentences of "body"), and the last slide is the call to action.
- For an article, "article": {"title" (what people search for, under 70 characters), "description" (under 155 characters), "body" (Markdown, 800 to 1400 words, H2 sections, a short intro, practical steps or examples, a conclusion with a call to visit ${brandOf(opts.plan).site}), "tags" (4)}. Every fact must come from the company information below or be common knowledge; no invented statistics. "caption" and "linkedinText" announce the article.
- Every visual must show this company's real product or service in use by its real audience, as described in the brand profile and company files below.
${IMAGE_PROMPT_GUIDE}
${VIDEO_PROMPT_GUIDE}
${STOCK_QUERY_GUIDE} Give one "stockQuery" for the picture and one per reel scene.
- Never invent clients, numbers, awards or results.`,
    prompt: `Plan: ${opts.plan.summary} Audience: ${opts.plan.audience}
${opts.plan.strategy ? `Strategy every post carries: ${JSON.stringify({ positioning: opts.plan.strategy.positioning, bigIdea: opts.plan.strategy.bigIdea, keyMessages: opts.plan.strategy.keyMessages, audiences: opts.plan.strategy.audiences })}
Hooks planned for the other pieces, so yours is different: ${opts.plan.posts.map((p) => p.title).filter((t) => t !== opts.post.title).join(" | ")}` : ""}
Post: ${JSON.stringify(opts.post)}
${opts.notes ? `The Reviewer sent your last draft back with these notes. Fix all of them:\n${opts.notes}\nLast draft: ${JSON.stringify(opts.previous)}` : ""}

${await companyContext(opts.plan.adProjectId)}

Return JSON: {"caption", "linkedinText", "hashtags": [], "onImageText", "imagePrompt", "stockQuery"${opts.post.format === "reel" ? `, "scenes": [{"onScreenText", ${voiceover ? '"voiceover", ' : ""}"aiPrompt", "stockQuery", "durationSec"}]` : ""}${opts.post.format === "carousel" ? ', "slides": [{"heading", "body"}]' : ""}${opts.post.format === "article" ? ', "article": {"title", "description", "body", "tags": []}' : ""}}`,
  });
}

const reviewSchema = z.object({
  verdict: z.unknown().transform((v) => (String(v).toLowerCase().startsWith("approve") ? "approve" : "revise") as "approve" | "revise"),
  score: z.coerce.number().min(0).max(10).catch(6),
  notes: z.unknown().transform(asList),
  virality: z.object({ score: z.coerce.number().min(0).max(10), why: text, boost: text }).nullish().catch(null),
});

export async function reviewerCheck(opts: { post: { title: string; format: string; channels: string[]; brief: string }; draft: Draft; plan?: CmoPlan }) {
  const review = await aiJson({
    purpose: "CMO review",
    temperature: 0.2,
    schema: reviewSchema,
    system: `You are the Reviewer on ${brandOf(opts.plan).name}'s AI marketing team: brand guardian and quality editor. Be strict but fair.
Ask first: would the target audience stop for this first line, and could a competitor post it unchanged? A hook that fails either test goes back with a sharper line you suggest.
${HOOK_PLAYBOOK}
Send the draft back ("revise") if any of these fail: for an article, every fact is supported by the company information or is common knowledge, and it reads as genuinely useful rather than an advert; the first line hooks; it fits each platform; the call to action is clear; hashtags are relevant; it sounds like ${brandOf(opts.plan).name} and names no other company as the sender; it makes no invented or unprovable claims (clients, numbers, awards, guarantees); and the image and video prompts show the real product in a specific, real situation with camera and lighting direction, instead of generic or abstract technology imagery.
${DESIGN_REVIEW_CHECKS}
${COPY_REVIEW_CHECKS}
Approve when it is good enough to post. Score 9 or 10 only for work you would put money behind; 7 or 8 is good enough to post. Give at most 4 short notes, each saying exactly what to change and to what.
Also judge its viral potential: would a stranger stop, feel something, and save it or send it to one named kind of person? Most good posts score 4 to 6; 8 or more is rare. This is a judgement, never a promise, and it does not change your verdict.`,
    prompt: `Post: ${JSON.stringify(opts.post)}\nDraft: ${JSON.stringify(opts.draft)}${opts.plan?.strategy ? `\nBig idea it should carry: ${opts.plan.strategy.bigIdea}` : ""}\n\n${await companyContext(opts.plan?.adProjectId)}\n\nReturn JSON: {"verdict": "approve"|"revise", "score": 0-10, "notes": [], "virality": {"score": 0-10, "why": one sentence, "boost": the one change that would make people share it more}}`,
  });
  // Checked by code too, because a reviewer that is an AI easily misses its own habits.
  const d = opts.draft;
  const robotic = roboticPhrases([d.caption, d.linkedinText, d.onImageText, ...(d.slides ?? []).flatMap((s) => [s.heading, s.body]), d.article?.body ?? ""].join("\n"));
  return robotic.length ? { ...review, verdict: "revise" as const, notes: [...review.notes, `Sounds machine-written. Say these the way a person would: ${robotic.map((x) => `"${x}"`).join(", ")}`] } : review;
}

const lookSchema = z.object({
  ok: z.unknown().optional().transform((v) => v !== false && String(v).toLowerCase() !== "false"),
  number: z.coerce.number().int().min(1).catch(1),
  problem: z.unknown().optional().transform((v) => asText(v).slice(0, 240)),
  picture: z.unknown().optional().transform((v) => asText(v).slice(0, 400)),
});

/** The Reviewer looks at the finished pictures of a post, and names the one that lets it down, if any. */
export async function reviewerLook(opts: { post: { title: string; format: string }; plan: CmoPlan; pictures: Buffer[] }) {
  const project = await brandProject(opts.plan.adProjectId);
  const image = await contactSheet(opts.pictures.map((data, i) => ({ label: String(i + 1), data })), opts.pictures.length > 1 ? { width: 480, height: 600 } : { width: 864, height: 1080 });
  return aiJson({
    purpose: "CMO design review",
    temperature: 0.2,
    schema: lookSchema,
    images: [image],
    system: `You are the Reviewer on ${brandOf(opts.plan).name}'s AI marketing team, now looking at finished designs. The number in each corner is only a label and is not part of the design.
Send one back ("ok": false) only for a fault a viewer would notice: a crowded or messy picture behind the words, words that are hard to read or that cover a face, broken hands or faces, stray letters or marks drawn into the picture, no clear subject, a picture that has nothing to do with the post, or a cheap stock-photo look. Taste alone is not a fault.
The lettering, its place and the logo are fixed. Only the picture behind them can be made again.
${styleText(project)}`,
    prompt: `Post: ${JSON.stringify({ title: opts.post.title, format: opts.post.format })}\n\nReturn JSON: {"ok": true or false, "number": the worst one, "problem": one short sentence, "picture": what the new picture should show instead, in one or two sentences}`,
  });
}

const reportSchema = z.object({ report: z.unknown().transform((v) => asText(v).slice(0, 1500)), learnings: z.unknown().transform(asList) });

export async function analystReport(opts: { goal: string; posts: { title: string; format: string; channels: string[]; status: string; metrics: unknown; pillar: string }[]; ads?: { hook: string; format: string; status: string; metrics: unknown; verdict: string | null }[]; plan?: CmoPlan | null; test?: string | null }) {
  return aiJson({
    purpose: "CMO report",
    temperature: 0.3,
    schema: reportSchema,
    system: `You are the Analyst on ${brandOf(opts.plan).name}'s AI marketing team. Summarise what happened and what to learn, from the numbers given only. If numbers are missing, say so instead of guessing.
${ANALYST_PLAYBOOK}
"report" is a short WhatsApp message for the owner: what was posted, which ads are ready, the best and weakest piece, and the one next step you recommend. "learnings" are 2 to 4 short marketing lessons the whole team, Ember included, should reuse next time. Never write a lesson about technical failures or missing numbers; return an empty list instead.`,
    prompt: `Goal: ${opts.goal}\n${opts.plan?.strategy ? `Experiments planned: ${opts.plan.strategy.experiments.join("; ")}\n` : ""}${opts.test ? `A/B test: ${opts.test}\n` : ""}Posts: ${JSON.stringify(opts.posts)}\nAds: ${JSON.stringify(opts.ads ?? [])}\n\nReturn JSON: {"report", "learnings": []}`,
  });
}

const conciergeSchema = z.object({
  action: z.enum(["new_goal", "status", "report", "improve", "approve_plan", "change_plan", "pause", "resume", "stop", "set_mode", "chat"]).catch("chat"),
  goal: z.unknown().transform(asText).optional(),
  feedback: z.unknown().transform(asText).optional(),
  autonomy: z.unknown().transform((v) => (["approve_each", "approve_plan", "full"].includes(String(v)) ? (String(v) as "approve_each" | "approve_plan" | "full") : undefined)).optional(),
  publishMode: z.unknown().transform((v) => (["auto", "whatsapp"].includes(String(v)) ? (String(v) as "auto" | "whatsapp") : undefined)).optional(),
  reply: z.unknown().transform(asText),
});

export async function conciergeRoute(message: string, state: unknown) {
  return aiJson({
    purpose: "WhatsApp concierge",
    temperature: 0.2,
    schema: conciergeSchema,
    system: `You are the WhatsApp concierge for ${currentWorkspace().owner ? "Plinkmind's" : "the company's"} AI CMO. The owner writes to you in any language (often Hinglish). Pick one action:
- "new_goal": they want something achieved (more reach, engagement, followers, website visits, a launch, a campaign) or made (posts, reels, ads, memes, a video). Put a clear goal in "goal", keeping every number, format, topic, company name and website link they named.
- "status": they ask how the CMO's missions and posts are going.
- "report": they ask for a report, results, or what is ready or stuck.
- "improve": they tell the team something to do better or differently from now on (a lesson, a rule, a preference). Put it in "feedback".
- "approve_plan": they approve the plan that is waiting.
- "change_plan": they want the waiting plan changed. Put their wishes in "feedback".
- "pause", "resume", "stop": for the running mission.
- "set_mode": they want to change how much is asked of them. "autonomy": approve_each (approve every post), approve_plan (approve the plan only) or full (never ask). "publishMode": auto (post to Instagram and LinkedIn yourself) or whatsapp (send posts to them to upload).
- "chat": anything else; answer helpfully.
"reply" is one or two short, friendly sentences in the owner's language. Never claim something was done before it is. The team makes ads but never spends money; launching an ad is done by the owner in the app.`,
    prompt: `State: ${JSON.stringify(state)}\n\nOwner: ${message}`,
  });
}
