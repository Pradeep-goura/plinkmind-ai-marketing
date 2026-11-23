// The structured format every agent must return, and tools to read it reliably.
import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { STOCK_QUERY_GUIDE, VIDEO_PROMPT_GUIDE } from "@/media/visual-prompts";

/** Models sometimes return a list or object where text is expected. Keep the content instead of failing. */
function toText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join("\n");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}: ${toText(v)}`).join("\n");
  }
  return "";
}

const looseText = z.unknown().optional().transform(toText);
const toList = (v: unknown) => (Array.isArray(v) ? v.map(toText).filter(Boolean) : toText(v) ? [toText(v)] : []);
const looseList = z.unknown().optional().transform(toList);

const sceneSchema = z.object({
  // Accepts values such as "4s", and keeps each scene within the 1-30 seconds that rendering supports.
  durationSec: z.unknown().optional().transform((v) => {
    const n = Number.parseFloat(String(v));
    return Number.isFinite(n) ? Math.min(30, Math.max(1, n)) : 4;
  }),
  voiceover: looseText,
  onScreenText: looseText,
  visual: looseText,
  aiPrompt: z.unknown().optional().transform((v) => toText(v) || undefined),
  stockQuery: z.unknown().optional().transform((v) => toText(v).slice(0, 80) || undefined),
});

export const videoPlanSchema = z.object({
  objective: looseText,
  audience: looseText,
  concept: looseText,
  hook: looseText,
  scenes: z.array(sceneSchema).min(1).transform((s) => s.slice(0, 20)),
  shotList: looseList,
  editingInstructions: looseText,
  musicSuggestion: looseText,
  socialCaption: looseText,
  callToAction: looseText,
  alternativeHooks: looseList,
  performanceMetrics: looseList,
});

const EVIDENCE_STATUSES = ["verified", "external_source", "assumption"] as const;

const evidenceItem = z.unknown().transform((raw) => {
  if (typeof raw === "string") return { claim: raw, status: "assumption" as const, source: null as string | null };
  const r = (raw ?? {}) as { claim?: unknown; status?: unknown; source?: unknown };
  const status = EVIDENCE_STATUSES.find((x) => x === r.status) ?? ("assumption" as const);
  return { claim: toText(r.claim), status, source: toText(r.source) || null };
});

const deliverableItem = z.unknown().transform((raw) => {
  const r = (raw ?? {}) as { title?: unknown; content_type?: unknown; platform?: unknown; body?: unknown };
  return { title: toText(r.title) || "Untitled", content_type: toText(r.content_type) || "document", platform: toText(r.platform), body: toText(r.body) };
});

export const agentOutputSchema = z
  .object({
    summary: looseText,
    body_markdown: looseText,
    deliverables: z.array(deliverableItem).catch([]).default([]).transform((d) => d.filter((x) => x.body.trim())),
    evidence: z.array(evidenceItem).catch([]).default([]).transform((e) => e.filter((x) => x.claim.trim())),
    open_questions: looseList,
    image_prompts: z.unknown().optional().transform((v) => (v === undefined || v === null ? undefined : toList(v))),
    // A broken plan is reported separately, so that it does not discard the rest of the agent's work.
    video_plan: videoPlanSchema.nullish().catch(null),
  })
  .transform((o) => ({ ...o, summary: o.summary.trim() || (o.body_markdown || o.deliverables[0]?.body || "").slice(0, 240) }))
  .refine((o) => o.body_markdown.trim() || o.deliverables.length, { message: "Output has no content." });

export type AgentOutput = z.infer<typeof agentOutputSchema>;

export const OUTPUT_CONTRACT = `Return only one JSON object, with no text around it, in this format:
{
  "summary": "2-3 sentences stating what you produced and the key findings",
  "body_markdown": "your complete work in Markdown",
  "deliverables": [{"title": "...", "content_type": "social_post | carousel | blog_article | landing_page | email | video_script | campaign_brief | report | content_calendar | image_brief | document", "platform": "Instagram, LinkedIn, Website or empty", "body": "finished copy for one asset"}],
  "evidence": [{"claim": "a factual claim you relied on", "status": "verified | external_source | assumption", "source": "resource title or URL, or null"}],
  "open_questions": ["information a person must confirm"],
  "image_prompts": ["only when image prompts were requested"],
  "video_plan": null
}
Use "deliverables" for each finished asset a person could publish or use. Leave it empty for internal research or analysis.
Evidence rules: "verified" only for facts from a resource marked verified company information or approved brand asset. "external_source" needs a URL you actually read. Everything else is "assumption".`;

export const VIDEO_PLAN_CONTRACT = `Set "video_plan" to this object when you produce a video or Reel plan:
{"objective":"","audience":"","concept":"","hook":"","scenes":[{"durationSec":4,"voiceover":"","onScreenText":"under 10 words","visual":"","aiPrompt":"","stockQuery":""}],"shotList":[""],"editingInstructions":"","musicSuggestion":"","socialCaption":"","callToAction":"","alternativeHooks":[""],"performanceMetrics":[""]}
${VIDEO_PROMPT_GUIDE}
${STOCK_QUERY_GUIDE}`;

/**
 * Finds a JSON object in a model response. Handles code fences, surrounding text, raw line breaks
 * inside strings, trailing commas and responses that were cut off before the closing brace.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  const candidates = [trimmed, fenced?.[1]?.trim(), start !== -1 && end > start ? trimmed.slice(start, end + 1) : undefined].filter(Boolean) as string[];
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* try the next candidate */
    }
  }
  if (start !== -1) {
    for (const candidate of [fenced?.[1]?.trim(), trimmed.slice(start)]) {
      if (!candidate?.startsWith("{")) continue;
      try {
        const repaired = JSON.parse(jsonrepair(candidate));
        if (repaired && typeof repaired === "object") return repaired;
      } catch {
        /* try the next candidate */
      }
    }
  }
  throw new Error("The response did not contain valid JSON.");
}

export function parseAgentOutput(text: string): AgentOutput {
  return agentOutputSchema.parse(extractJson(text));
}

/** Last resort: keeps readable work that was not in the required format, and flags it for a person. */
export function salvageOutput(text: string): AgentOutput | null {
  const clean = text.trim();
  if (clean.length < 200 || clean.startsWith("{")) return null;
  return {
    summary: clean.slice(0, 240),
    body_markdown: clean,
    deliverables: [],
    evidence: [],
    open_questions: ["This agent's response was not in the expected format, so it was saved as plain text. Check it carefully."],
    image_prompts: undefined,
    video_plan: null,
  };
}
