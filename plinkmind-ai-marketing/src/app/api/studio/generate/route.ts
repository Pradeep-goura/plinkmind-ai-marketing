import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { startWorkflow } from "@/orchestrator/engine";
import { CONTENT_TYPES } from "@/services/content";

const inputSchema = z.object({
  contentType: z.string().refine((t) => CONTENT_TYPES[t], "Choose a content type."),
  brief: z.string().trim().min(5, "Describe what you need in a sentence or two.").max(6000),
  title: z.string().trim().max(200).optional(),
  platform: z.string().max(80).default(""),
  audience: z.string().max(500).default(""),
  objective: z.string().max(500).default(""),
  keyword: z.string().max(200).optional(),
  campaignId: z.string().uuid().nullish(),
  agentId: z.string().optional(),
});

/** Picks the right specialist for each format. */
const DEFAULT_AGENT: Record<string, string> = {
  social_post: "social",
  carousel: "social",
  blog_article: "seo-content",
  landing_page: "seo-content",
  email: "seo-content",
  guide: "seo-content",
  video_script: "video",
  image_brief: "creative",
  infographic: "creative",
  presentation: "campaign",
  campaign_brief: "campaign",
  content_calendar: "distribution",
  report: "analytics",
  document: "seo-content",
};

export const POST = route(async (req) => {
  rateLimit("generate", 60, 60000);
  const input = await parseBody(req, inputSchema);
  const agentId = input.agentId || DEFAULT_AGENT[input.contentType] || "seo-content";
  const db = await getDb();
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  if (!agent?.enabled) throw new ApiError(400, "The agent for this format is turned off. Turn it on from the AI Agents page.", "AGENT_DISABLED");
  const label = CONTENT_TYPES[input.contentType];
  const details = [
    `Create: ${label}`,
    input.platform && `Platform: ${input.platform}`,
    input.audience && `Target audience: ${input.audience}`,
    input.objective && `Marketing objective: ${input.objective}`,
    input.keyword && `Primary keyword: ${input.keyword}`,
    `Brief: ${input.brief}`,
    input.contentType === "image_brief" ? "Fill image_prompts with 3 detailed, distinct image-generation prompts." : "",
  ].filter(Boolean).join("\n");
  const wf = await startWorkflow({
    objective: details,
    title: input.title || `${label}: ${input.brief.slice(0, 60)}`,
    source: "studio",
    campaignId: input.campaignId ?? null,
    meta: { contentSpec: { title: input.title, contentType: input.contentType, platform: input.platform, audience: input.audience, objective: input.objective } },
    tasks: [{ key: "generate", agent_id: agentId, title: `Create ${label.toLowerCase()}`, instructions: `${details}\nPut the finished copy in body_markdown. Leave deliverables empty.`, depends_on: [], review: false }],
  });
  return { workflowId: wf.id };
});
