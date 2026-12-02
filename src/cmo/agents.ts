// The AI CMO's team. Each agent is one focused AI call with its own role and a checked JSON answer.
// The Strategist plans, the Copywriter writes, the Reviewer sends work back, the Analyst learns from results,
// and the Concierge talks to the owner on WhatsApp.
import { desc, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { CmoChannel, CmoFormat, CmoPlan } from "@/db/schema";
import { getSetting } from "@/lib/settings";
import { aiJson, asList, asText } from "@/ads/ai";
import { getVoice, voiceBlock } from "@/growth/config";
import { IMAGE_PROMPT_GUIDE, STOCK_QUERY_GUIDE, VIDEO_PROMPT_GUIDE } from "@/media/visual-prompts";

export const TEAM = {
  cmo: "CMO",
  strategist: "Strategist",
  copywriter: "Copywriter",
  reviewer: "Reviewer",
  designer: "Designer",
  producer: "Reel producer",
  publisher: "Publisher",
  analyst: "Analyst",
  concierge: "WhatsApp concierge",
} as const;

/** What the team knows about the company: the latest Ads Studio brand scan and the company files in the library. */
export async function companyContext() {
  const db = await getDb();
  const [brand] = await db.select({ brand: schema.adProjects.brand }).from(schema.adProjects).orderBy(desc(schema.adProjects.updatedAt)).limit(1);
  const files = await db
    .select({ title: schema.resources.title, description: schema.resources.description, text: schema.resources.textContent })
    .from(schema.resources)
    .where(inArray(schema.resources.category, ["company", "brand"]))
    .orderBy(desc(schema.resources.updatedAt))
    .limit(8);
  const learnings = await getSetting<string[]>("cmo.learnings", []);
  const voice = voiceBlock(await getVoice());
  const b = brand?.brand;
  return [
    voice,
    b ? `Brand profile from the website: ${JSON.stringify({ name: b.name, oneLiner: b.oneLiner, products: b.products, audience: b.audience, tone: b.tone, valueProps: b.valueProps, proofPoints: b.proofPoints, offers: b.offers, avoid: b.avoid, website: b.url })}` : "No brand scan yet. Use the company rules and files below.",
    files.length ? `Company files:\n${files.map((f) => `- ${f.title}: ${f.description} ${f.text.slice(0, 600)}`).join("\n")}` : "",
    learnings.length ? `Lessons from earlier missions (use them):\n${learnings.slice(-12).map((l) => `- ${l}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const planSchema = z.object({
  summary: z.unknown().transform(asText),
  objective: z.unknown().transform(asText),
  audience: z.unknown().transform(asText),
  pillars: z.unknown().transform(asList),
  kpis: z.unknown().transform(asList),
  needs: z.unknown().transform(asList),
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
        channels: z.unknown().transform((v) => asList(v).map((c) => c.toLowerCase().replace(/[^a-z]/g, "")).map((c) => (c === "githubpages" ? "blog" : c)).filter((c): c is CmoChannel => ["instagram", "linkedin", "devto", "blog"].includes(c))),
        day: z.coerce.number().int().min(0).max(30).catch(0),
        time: z.unknown().transform((v) => (/^\d{1,2}:\d{2}$/.test(asText(v)) ? asText(v).padStart(5, "0") : "18:00")),
        pillar: z.unknown().transform(asText),
        brief: z.unknown().transform(asText),
      }),
    )
    .min(1)
    .max(14),
});

export async function strategistPlan(opts: { goal: string; feedback?: string | null; channels: string[]; maxPosts: number; previous?: CmoPlan | null; today: string }): Promise<CmoPlan> {
  const out = await aiJson({
    purpose: "CMO plan",
    temperature: 0.6,
    schema: planSchema,
    system: `You are the Chief Marketing Officer of Plinkmind, leading a team of AI agents. You turn a goal into a concrete organic social plan your team can produce without help.
Think like a strong CMO: one clear objective, the right audience, 2 to 4 content pillars, a realistic posting rhythm, and measurable KPIs (reach, engagement rate, profile visits, website clicks).
Rules:
- Only these channels exist: ${opts.channels.join(", ")}. Instagram suits reels, stories, carousels and visual posts; LinkedIn suits B2B proof, carousels, explainers and thought leadership; "devto" (dev.to) and "blog" (the company blog) take SEO articles only.
- Formats: "image" (one designed picture with a short line of text), "reel" (a 10 to 20 second vertical video made of 3 to 5 scenes with moving pictures and captions), "story" (one vertical picture for Instagram stories, morning or evening, light and timely)${opts.channels.some((c) => c === "instagram" || c === "linkedin") ? ', "carousel" (3 to 6 slides that teach or list something, saved and shared a lot)' : ""}${opts.channels.some((c) => c === "devto" || c === "blog") ? ', "article" (an 800 to 1400 word SEO article answering a question the audience searches for, with a cover picture; channels devto and/or blog, optionally linkedin to announce it)' : ""}.
- Mix the formats when the channels allow it. Articles only go to devto, blog and linkedin; stories only to instagram.
- At most ${opts.maxPosts} posts. Spread them over days (day 0 is the first day), at good local times ("HH:MM", 24-hour).
- "needs" lists what only a human can give that would clearly improve the work, such as real product photos, a demo video or a client permission. Ask for at most 3 things. The team proceeds without them.
- No paid ads, no spending, no fake engagement, no invented claims.`,
    prompt: `Today: ${opts.today}
Goal from the owner: ${opts.goal}
${opts.feedback ? `The owner asked for these changes to the last plan: ${opts.feedback}\nLast plan: ${JSON.stringify(opts.previous)}` : ""}

${await companyContext()}

Return JSON: {"summary": 2 to 3 sentences for the owner, "objective", "audience", "pillars": [], "kpis": [], "needs": [], "posts": [{"title", "format": "image"|"reel"|"story"|"carousel"|"article", "channels": [], "day", "time", "pillar", "brief": what the post says and shows, and why}]}`,
  });
  return {
    ...out,
    needs: out.needs.slice(0, 3),
    posts: out.posts
      .slice(0, opts.maxPosts)
      .map((p, i) => ({ ...p, ref: `P${i + 1}`, channels: fitChannels(p.format, p.channels, opts.channels as CmoChannel[]) }))
      .map((p) => (p.channels.length ? p : { ...p, format: "image" as CmoFormat, channels: fitChannels("image", [], opts.channels as CmoChannel[]) }))
      .filter((p) => p.channels.length),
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

const draftSchema = z.object({
  caption: z.unknown().transform((v) => asText(v).slice(0, 2000)),
  linkedinText: z.unknown().transform((v) => asText(v).slice(0, 2800)),
  hashtags: z.unknown().transform((v) => asList(v).map((h) => h.replace(/^#+/, "").replace(/\s+/g, "")).filter(Boolean).slice(0, 15)),
  onImageText: z.unknown().transform((v) => asText(v).slice(0, 80)),
  imagePrompt: z.unknown().transform(asText),
  stockQuery: z.unknown().optional().transform((v) => asText(v).slice(0, 80) || undefined),
  scenes: z
    .array(
      z.object({
        onScreenText: z.unknown().transform((v) => asText(v).slice(0, 70)),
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
  return aiJson({
    purpose: "CMO copywriting",
    temperature: 0.8,
    schema: draftSchema,
    system: `You are the Copywriter on Plinkmind's AI marketing team. You write social posts that stop the scroll and earn real engagement.
- Instagram "caption": a strong first line (the hook), short lines, one clear call to action (visit plinkmind.world, comment, save or share). Emojis sparingly.
- LinkedIn "linkedinText": professional and specific, 600 to 1300 characters, a hook in the first line, a short story or insight, a call to action.
- "hashtags": 6 to 12 relevant ones without the # sign, mixing broad (AR, VR) and niche (XR training, digital twins).
- "onImageText": at most 8 words shown on the picture or first frame.
- "onImageText" and each scene's "onScreenText" must work on their own as a scroll-stopping line: a question, a bold claim the brand can back, or a before/after. No vague slogans.
- For a reel, "scenes": 3 to 5 scenes of 3 to 5 seconds; the first one is the hook, the last one shows the call to action.
- For a story, "onImageText" is the whole message (at most 10 words) and "caption" can stay short; stories have no caption on Instagram.
- For a carousel, "slides": 3 to 6 slides; slide 1 is the hook ("heading" only), the middle slides each teach one point ("heading" plus one or two sentences of "body"), and the last slide is the call to action.
- For an article, "article": {"title" (what people search for, under 70 characters), "description" (under 155 characters), "body" (Markdown, 800 to 1400 words, H2 sections, a short intro, practical steps or examples, a conclusion with a call to visit plinkmind.world), "tags" (4)}. Every fact must come from the company information below or be common knowledge; no invented statistics. "caption" and "linkedinText" announce the article.
- Every visual must show this company's real product or service in use by its real audience, as described in the brand profile and company files below.
${IMAGE_PROMPT_GUIDE}
${VIDEO_PROMPT_GUIDE}
${STOCK_QUERY_GUIDE} Give one "stockQuery" for the picture and one per reel scene.
- Never invent clients, numbers, awards or results.`,
    prompt: `Plan: ${opts.plan.summary} Audience: ${opts.plan.audience}
Post: ${JSON.stringify(opts.post)}
${opts.notes ? `The Reviewer sent your last draft back with these notes. Fix all of them:\n${opts.notes}\nLast draft: ${JSON.stringify(opts.previous)}` : ""}

${await companyContext()}

Return JSON: {"caption", "linkedinText", "hashtags": [], "onImageText", "imagePrompt", "stockQuery"${opts.post.format === "reel" ? ', "scenes": [{"onScreenText", "aiPrompt", "stockQuery", "durationSec"}]' : ""}${opts.post.format === "carousel" ? ', "slides": [{"heading", "body"}]' : ""}${opts.post.format === "article" ? ', "article": {"title", "description", "body", "tags": []}' : ""}}`,
  });
}

const reviewSchema = z.object({
  verdict: z.unknown().transform((v) => (String(v).toLowerCase().startsWith("approve") ? "approve" : "revise") as "approve" | "revise"),
  score: z.coerce.number().min(0).max(10).catch(6),
  notes: z.unknown().transform(asList),
});

export async function reviewerCheck(opts: { post: { title: string; format: string; channels: string[]; brief: string }; draft: Draft }) {
  return aiJson({
    purpose: "CMO review",
    temperature: 0.2,
    schema: reviewSchema,
    system: `You are the Reviewer on Plinkmind's AI marketing team: brand guardian and quality editor. Be strict but fair.
Send the draft back ("revise") if any of these fail: for an article, every fact is supported by the company information or is common knowledge, and it reads as genuinely useful rather than an advert; the first line hooks; it fits each platform; the call to action is clear; hashtags are relevant; it sounds like Plinkmind; it makes no invented or unprovable claims (clients, numbers, awards, guarantees); and the image and video prompts show the real product in a specific, real situation with camera and lighting direction, instead of generic or abstract technology imagery.
Approve when it is good enough to post. Give at most 4 short, concrete notes.`,
    prompt: `Post: ${JSON.stringify(opts.post)}\nDraft: ${JSON.stringify(opts.draft)}\n\n${await companyContext()}\n\nReturn JSON: {"verdict": "approve"|"revise", "score": 0-10, "notes": []}`,
  });
}

const reportSchema = z.object({ report: z.unknown().transform((v) => asText(v).slice(0, 1500)), learnings: z.unknown().transform(asList) });

export async function analystReport(opts: { goal: string; posts: { title: string; format: string; channels: string[]; status: string; metrics: unknown; pillar: string }[] }) {
  return aiJson({
    purpose: "CMO report",
    temperature: 0.3,
    schema: reportSchema,
    system: `You are the Analyst on Plinkmind's AI marketing team. Summarise what happened and what to learn, from the numbers given only. If numbers are missing, say so instead of guessing.
"report" is a short WhatsApp message for the owner: what was posted, the best and weakest post, and the next step. "learnings" are 2 to 4 short lessons the team should reuse next time.`,
    prompt: `Goal: ${opts.goal}\nPosts: ${JSON.stringify(opts.posts)}\n\nReturn JSON: {"report", "learnings": []}`,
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
    system: `You are the WhatsApp concierge for Plinkmind's AI CMO. The owner writes to you in any language (often Hinglish). Pick one action:
- "new_goal": they want something achieved (more reach, engagement, followers, website visits, a launch, a campaign). Put a clear one-line goal in "goal".
- "status": they ask how the CMO's missions and posts are going.
- "report": they ask for today's report, the leads, emails, replies, or what is stuck.
- "improve": they tell the team something to do better or differently from now on (a lesson, a rule, a preference). Put it in "feedback".
- "approve_plan": they approve the plan that is waiting.
- "change_plan": they want the waiting plan changed. Put their wishes in "feedback".
- "pause", "resume", "stop": for the running mission.
- "set_mode": they want to change how much is asked of them. "autonomy": approve_each (approve every post), approve_plan (approve the plan only) or full (never ask). "publishMode": auto (post to Instagram and LinkedIn yourself) or whatsapp (send posts to them to upload).
- "chat": anything else; answer helpfully.
"reply" is one or two short, friendly sentences in the owner's language. Never claim something was done before it is. The CMO never spends money.`,
    prompt: `State: ${JSON.stringify(state)}\n\nOwner: ${message}`,
  });
}
