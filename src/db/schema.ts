// The complete database structure. Run `npm run db:generate` after changing this file.
import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});

/** API keys entered on the Settings page, encrypted with AES-256-GCM. */
export const secrets = pgTable("secrets", {
  key: text("key").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  updatedAt: updatedAt(),
});

export const agents = pgTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role").notNull(),
  systemPrompt: text("system_prompt").notNull(),
  tools: jsonb("tools").$type<string[]>().notNull().default([]),
  resourceCategories: jsonb("resource_categories").$type<string[]>().notNull().default([]),
  color: text("color").notNull().default("#3A2BE0"),
  enabled: boolean("enabled").notNull().default(true),
  isCommander: boolean("is_commander").notNull().default(false),
  builtin: boolean("builtin").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(100),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const conversations = pgTable("conversations", {
  id: id(),
  agentId: text("agent_id").notNull().references(() => agents.id),
  title: text("title").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const chatMessages = pgTable("chat_messages", {
  id: id(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").$type<"user" | "assistant" | "error">().notNull(),
  content: text("content").notNull(),
  workflowId: uuid("workflow_id"),
  createdAt: createdAt(),
});

export const campaigns = pgTable("campaigns", {
  id: id(),
  name: text("name").notNull(),
  objective: text("objective").notNull().default(""),
  audience: text("audience").notNull().default(""),
  market: text("market").notNull().default(""),
  channels: jsonb("channels").$type<string[]>().notNull().default([]),
  startDate: text("start_date"),
  endDate: text("end_date"),
  budget: text("budget"),
  kpis: text("kpis").notNull().default(""),
  status: text("status").notNull().default("draft"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type WorkflowMeta = {
  /** Set by studios: the generated text becomes one content item with these details. */
  contentSpec?: {
    title?: string;
    contentType: string;
    platform?: string;
    audience?: string;
    objective?: string;
    regenerateId?: string;
  };
  videoProjectId?: string;
  deliverablesSaved?: boolean;
  /** Tokens already used before the latest retry. A retry gets a fresh allowance. */
  budgetBase?: number;
};

export const workflows = pgTable("workflows", {
  id: id(),
  title: text("title").notNull(),
  objective: text("objective").notNull(),
  status: text("status").notNull().default("PENDING"),
  source: text("source").notNull().default("commander"),
  templateId: text("template_id"),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  meta: jsonb("meta").$type<WorkflowMeta>().notNull().default({}),
  finalSummary: text("final_summary"),
  finalOutput: text("final_output"),
  conflicts: jsonb("conflicts").$type<string[]>().notNull().default([]),
  tokensUsed: integer("tokens_used").notNull().default(0),
  error: text("error"),
  createdAt: createdAt(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
    parentTaskId: uuid("parent_task_id"),
    key: text("key").notNull(),
    agentId: text("agent_id").notNull().references(() => agents.id),
    title: text("title").notNull(),
    instructions: text("instructions").notNull(),
    kind: text("kind").$type<"step" | "info_request">().notNull().default("step"),
    status: text("status").notNull().default("PENDING"),
    position: integer("position").notNull().default(0),
    reviewRequired: boolean("review_required").notNull().default(false),
    attempts: integer("attempts").notNull().default(0),
    revisionCount: integer("revision_count").notNull().default(0),
    reviewNotes: text("review_notes"),
    output: jsonb("output"),
    error: text("error"),
    tokensUsed: integer("tokens_used").notNull().default(0),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("tasks_workflow_idx").on(t.workflowId), index("tasks_status_idx").on(t.status)],
);

export const taskDependencies = pgTable(
  "task_dependencies",
  {
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    dependsOnTaskId: uuid("depends_on_task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.dependsOnTaskId] })],
);

/** Every real message passed between agents through the orchestrator. */
export const agentMessages = pgTable(
  "agent_messages",
  {
    id: id(),
    workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
    taskId: uuid("task_id"),
    fromAgentId: text("from_agent_id").notNull(),
    toAgentId: text("to_agent_id").notNull(),
    type: text("type").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("agent_messages_workflow_idx").on(t.workflowId)],
);

/** Execution log and audit trail. */
export const activityLog = pgTable(
  "activity_log",
  {
    id: id(),
    level: text("level").notNull().default("info"),
    actor: text("actor").notNull().default("system"),
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    workflowId: uuid("workflow_id"),
    taskId: uuid("task_id"),
    createdAt: createdAt(),
  },
  (t) => [index("activity_workflow_idx").on(t.workflowId), index("activity_created_idx").on(t.createdAt)],
);

export const usageLog = pgTable(
  "usage_log",
  {
    id: id(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    agentId: text("agent_id"),
    workflowId: uuid("workflow_id"),
    purpose: text("purpose").notNull().default("task"),
    createdAt: createdAt(),
  },
  (t) => [index("usage_created_idx").on(t.createdAt)],
);

export const resources = pgTable(
  "resources",
  {
    id: id(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    category: text("category").notNull(),
    trustLevel: text("trust_level").notNull(),
    status: text("status").notNull().default("active"),
    pinned: boolean("pinned").notNull().default(false),
    mimeType: text("mime_type"),
    originalName: text("original_name"),
    sizeBytes: integer("size_bytes"),
    storageKey: text("storage_key"),
    textContent: text("text_content").notNull().default(""),
    extractionStatus: text("extraction_status").notNull().default("not_applicable"),
    extractionError: text("extraction_error"),
    createdBy: text("created_by").notNull().default("user"),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    workflowId: uuid("workflow_id"),
    sourceUrl: text("source_url"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("resources_category_idx").on(t.category),
    index("resources_fts_idx").using("gin", sql`to_tsvector('english', ${t.title} || ' ' || ${t.description} || ' ' || ${t.textContent})`),
  ],
);

export const resourceVersions = pgTable("resource_versions", {
  id: id(),
  resourceId: uuid("resource_id").notNull().references(() => resources.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  trustLevel: text("trust_level").notNull(),
  mimeType: text("mime_type"),
  originalName: text("original_name"),
  sizeBytes: integer("size_bytes"),
  storageKey: text("storage_key"),
  textContent: text("text_content").notNull().default(""),
  note: text("note").notNull().default(""),
  createdBy: text("created_by").notNull().default("user"),
  createdAt: createdAt(),
});

export const contentItems = pgTable(
  "content_items",
  {
    id: id(),
    title: text("title").notNull(),
    contentType: text("content_type").notNull(),
    platform: text("platform").notNull().default(""),
    audience: text("audience").notNull().default(""),
    objective: text("objective").notNull().default(""),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    body: text("body").notNull().default(""),
    mediaResourceIds: jsonb("media_resource_ids").$type<string[]>().notNull().default([]),
    approvalStatus: text("approval_status").notNull().default("draft"),
    publicationStatus: text("publication_status").notNull().default("unpublished"),
    archived: boolean("archived").notNull().default(false),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedVia: text("published_via"),
    publishedUrl: text("published_url"),
    agentId: text("agent_id"),
    workflowId: uuid("workflow_id"),
    taskId: uuid("task_id"),
    generationPrompt: text("generation_prompt"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("content_campaign_idx").on(t.campaignId), index("content_scheduled_idx").on(t.scheduledFor)],
);

export const contentVersions = pgTable("content_versions", {
  id: id(),
  contentId: uuid("content_id").notNull().references(() => contentItems.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  note: text("note").notNull().default(""),
  createdAt: createdAt(),
});

export type VideoScene = {
  durationSec: number;
  voiceover: string;
  onScreenText: string;
  visual: string;
  aiPrompt?: string;
  /** A few words for finding real stock footage of this scene. */
  stockQuery?: string;
  imageResourceId?: string | null;
  /** A video from the library, such as an AI clip, played instead of the still image. */
  clipResourceId?: string | null;
};

export type VideoPlan = {
  objective: string;
  audience: string;
  concept: string;
  hook: string;
  scenes: VideoScene[];
  shotList: string[];
  editingInstructions: string;
  musicSuggestion: string;
  socialCaption: string;
  callToAction: string;
  alternativeHooks: string[];
  performanceMetrics: string[];
  /** Burns an "AI-generated" label into every frame, for videos fronted by an AI creator. */
  aiDisclosure?: boolean;
};

export const videoProjects = pgTable("video_projects", {
  id: id(),
  title: text("title").notNull(),
  brief: text("brief").notNull().default(""),
  format: text("format").notNull().default("vertical"),
  plan: jsonb("plan").$type<VideoPlan>(),
  status: text("status").notNull().default("planning"),
  audioResourceId: uuid("audio_resource_id"),
  outputResourceId: uuid("output_resource_id"),
  contentId: uuid("content_id"),
  workflowId: uuid("workflow_id"),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  error: text("error"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** One AI clip request. The provider's job id is saved, so a clip that is still generating survives a restart. */
export const videoClips = pgTable(
  "video_clips",
  {
    id: id(),
    projectId: uuid("project_id").notNull().references(() => videoProjects.id, { onDelete: "cascade" }),
    sceneIndex: integer("scene_index").notNull(),
    prompt: text("prompt").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    durationSec: integer("duration_sec").notNull(),
    aspectRatio: text("aspect_ratio").notNull(),
    status: text("status").notNull().default("generating"),
    externalId: text("external_id"),
    pollUrl: text("poll_url"),
    resultUrl: text("result_url"),
    resourceId: uuid("resource_id"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("video_clips_project_idx").on(t.projectId), index("video_clips_status_idx").on(t.status)],
);

export const metricImports = pgTable("metric_imports", {
  id: id(),
  filename: text("filename").notNull(),
  rowCount: integer("row_count").notNull().default(0),
  isSample: boolean("is_sample").notNull().default(false),
  createdAt: createdAt(),
});

export const metrics = pgTable(
  "metrics",
  {
    id: id(),
    date: text("date").notNull(),
    channel: text("channel").notNull().default("all"),
    metric: text("metric").notNull(),
    value: doublePrecision("value").notNull(),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    importId: uuid("import_id").references(() => metricImports.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [index("metrics_date_idx").on(t.date), index("metrics_metric_idx").on(t.metric)],
);

/** What a brand scan learns from a website. */
export type BrandProfile = {
  name: string;
  url: string;
  oneLiner: string;
  products: string[];
  audience: string;
  tone: string[];
  valueProps: string[];
  proofPoints: string[];
  offers: string[];
  avoid: string[];
  palette: { primary: string; ink: string; accent?: string };
  logoUrl?: string | null;
};

export type Persona = { name: string; summary: string; pains: string[]; desires: string[]; objections: string[]; hooks: string[]; underserved?: boolean };

export type CompetitorAd = { competitor: string; text: string; headline?: string; startedAt?: string; daysRunning?: number; platforms?: string[]; link?: string; source: "meta_ad_library" | "web" | "manual" };

export type AdResearch = {
  competitors: { name: string; url?: string; positioning?: string }[];
  personas: Persona[];
  competitorAds: CompetitorAd[];
  angles: { name: string; why: string }[];
  gaps: string[];
  sources: { title: string; url: string }[];
  notes: string[];
};

/** One line in the agent's activity feed. "user" and "agent" lines are the command chat. */
export type AgentLogEntry = { at: string; kind: "step" | "done" | "error" | "user" | "agent"; text: string };

/** A fictional AI presenter for UGC-style ads. Always disclosed as AI-generated. */
export type AiCreator = { id: string; name: string; persona: string; look: string; style: string; voice: string; portraitResourceId?: string | null };

/** Lessons kept from results, fed into every later batch. */
export type AdLearning = { at: string; kind: "winner" | "loser"; adId: string; summary: string };

/** One brand's ads workspace: brand scan, research, ads and what results taught us. */
export const adProjects = pgTable("ad_projects", {
  id: id(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  status: text("status").notNull().default("new"),
  brand: jsonb("brand").$type<BrandProfile | null>(),
  research: jsonb("research").$type<AdResearch | null>(),
  competitorNames: jsonb("competitor_names").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  learnings: jsonb("learnings").$type<AdLearning[]>().notNull().default(sql`'[]'::jsonb`),
  log: jsonb("log").$type<AgentLogEntry[]>().notNull().default(sql`'[]'::jsonb`),
  creators: jsonb("creators").$type<AiCreator[]>().notNull().default(sql`'[]'::jsonb`),
  /** The Meta campaign that holds this project's launched ads. */
  meta: jsonb("meta").$type<{ campaignId?: string; adsetId?: string; dailyBudget?: number; countries?: string[]; live?: boolean; syncedAt?: string } | null>(),
  error: text("error"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type AdMetrics = {
  impressions: number;
  spend: number;
  clicks: number;
  ctr: number;
  cpc: number | null;
  conversions: number;
  cpa: number | null;
  roas: number | null;
  thumbstop: number | null;
  holdRate: number | null;
  updatedAt: string;
};

export const ads = pgTable(
  "ads",
  {
    id: id(),
    projectId: uuid("project_id").notNull().references(() => adProjects.id, { onDelete: "cascade" }),
    parentAdId: uuid("parent_ad_id"),
    creatorId: text("creator_id"),
    format: text("format").notNull(),
    template: text("template").notNull().default("bold"),
    persona: text("persona").notNull().default(""),
    angle: text("angle").notNull().default(""),
    hook: text("hook").notNull().default(""),
    headline: text("headline").notNull().default(""),
    primaryText: text("primary_text").notNull().default(""),
    cta: text("cta").notNull().default("LEARN_MORE"),
    visual: jsonb("visual").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    imagePrompt: text("image_prompt").notNull().default(""),
    resourceId: uuid("resource_id"),
    videoProjectId: uuid("video_project_id"),
    status: text("status").notNull().default("draft"),
    metaAdId: text("meta_ad_id"),
    metaCreativeId: text("meta_creative_id"),
    metrics: jsonb("metrics").$type<AdMetrics | null>(),
    verdict: text("verdict"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ads_project_idx").on(t.projectId), index("ads_status_idx").on(t.status)],
);

/** One line in the CMO team's conversation: which agent said what, and to whom. */
export type CmoLogEntry = { at: string; agent: string; to?: string; text: string; kind?: "info" | "done" | "error" | "human" };

export type CmoFormat = "image" | "reel" | "story" | "carousel" | "article";
export type CmoChannel = "instagram" | "linkedin" | "devto" | "blog";
export type CmoPlanPost = { ref: string; title: string; format: CmoFormat; channels: CmoChannel[]; day: number; time: string; pillar: string; brief: string };

export type CmoPlan = {
  summary: string;
  objective: string;
  audience: string;
  pillars: string[];
  kpis: string[];
  posts: CmoPlanPost[];
  needs: string[];
};

/** A goal given to the AI CMO, such as "grow Plinkmind's reach". The CMO plans it and runs it. */
export const cmoMissions = pgTable("cmo_missions", {
  id: id(),
  goal: text("goal").notNull(),
  source: text("source").notNull().default("app"),
  status: text("status").notNull().default("planning"),
  plan: jsonb("plan").$type<CmoPlan | null>(),
  feedback: text("feedback"),
  log: jsonb("log").$type<CmoLogEntry[]>().notNull().default(sql`'[]'::jsonb`),
  report: text("report"),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  error: text("error"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type CmoPostResult = {
  instagram?: { mediaId: string; permalink?: string; error?: string };
  linkedin?: { postUrn: string; error?: string };
  devto?: { id: number; url: string };
  blog?: { path: string; url: string };
};
/** A long article for dev.to and the blog: Markdown body, tags and a short description for search results. */
export type CmoArticle = { title: string; description: string; body: string; tags: string[]; slug: string };
export type CmoPostMetrics = { reach?: number; likes?: number; comments?: number; saved?: number; shares?: number; views?: number; updatedAt: string };

export const cmoPosts = pgTable(
  "cmo_posts",
  {
    id: id(),
    missionId: uuid("mission_id").notNull().references(() => cmoMissions.id, { onDelete: "cascade" }),
    ref: text("ref").notNull(),
    title: text("title").notNull(),
    format: text("format").notNull(),
    channels: jsonb("channels").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    brief: text("brief").notNull().default(""),
    pillar: text("pillar").notNull().default(""),
    caption: text("caption").notNull().default(""),
    linkedinText: text("linkedin_text").notNull().default(""),
    hashtags: jsonb("hashtags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    onImageText: text("on_image_text").notNull().default(""),
    imagePrompt: text("image_prompt").notNull().default(""),
    scenes: jsonb("scenes").$type<{ onScreenText: string; aiPrompt: string; durationSec: number }[]>().notNull().default(sql`'[]'::jsonb`),
    resourceId: uuid("resource_id"),
    /** Further slides of a carousel, after the first one in resourceId. */
    extraResourceIds: jsonb("extra_resource_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    article: jsonb("article").$type<CmoArticle | null>(),
    videoProjectId: uuid("video_project_id"),
    status: text("status").notNull().default("planned"),
    reviewNotes: text("review_notes"),
    revisions: integer("revisions").notNull().default(0),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    results: jsonb("results").$type<CmoPostResult>().notNull().default(sql`'{}'::jsonb`),
    metrics: jsonb("metrics").$type<CmoPostMetrics | null>(),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("cmo_posts_mission_idx").on(t.missionId), index("cmo_posts_status_idx").on(t.status)],
);

/** Something the CMO asked the human for: an approval, a file or an answer. */
export const cmoRequests = pgTable("cmo_requests", {
  id: id(),
  missionId: uuid("mission_id").references(() => cmoMissions.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  question: text("question").notNull(),
  status: text("status").notNull().default("open"),
  answer: text("answer"),
  resourceIds: jsonb("resource_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The WhatsApp conversation with the owner, both directions. */
export const waMessages = pgTable("wa_messages", {
  id: id(),
  direction: text("direction").notNull(),
  waId: text("wa_id"),
  kind: text("kind").notNull().default("text"),
  body: text("body").notNull().default(""),
  status: text("status").notNull().default("sent"),
  error: text("error"),
  createdAt: createdAt(),
});

/** What the website audit found for a local business. */
export type LeadGap = { key: string; text: string };
export type LeadLogEntry = { at: string; who: string; text: string };

/**
 * Anyone the growth team might reach: a person asking for help on social media, a startup founder,
 * a local business or a brand to pitch. One row per person or business, so nobody is contacted twice.
 */
export const leads = pgTable(
  "leads",
  {
    id: id(),
    kind: text("kind").notNull(),
    source: text("source").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    name: text("name").notNull().default(""),
    company: text("company").notNull().default(""),
    role: text("role").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    website: text("website"),
    city: text("city").notNull().default(""),
    region: text("region").notNull().default(""),
    category: text("category").notNull().default(""),
    postUrl: text("post_url"),
    postText: text("post_text").notNull().default(""),
    gaps: jsonb("gaps").$type<LeadGap[]>().notNull().default(sql`'[]'::jsonb`),
    heat: text("heat").notNull().default("cold"),
    score: integer("score").notNull().default(0),
    reason: text("reason").notNull().default(""),
    status: text("status").notNull().default("new"),
    channel: text("channel").notNull().default("email"),
    subject: text("subject").notNull().default(""),
    draft: text("draft").notNull().default(""),
    shortDraft: text("short_draft").notNull().default(""),
    attachmentId: uuid("attachment_id"),
    followUps: integer("follow_ups").notNull().default(0),
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }),
    followUpAt: timestamp("follow_up_at", { withTimezone: true }),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    notes: text("notes").notNull().default(""),
    log: jsonb("log").$type<LeadLogEntry[]>().notNull().default(sql`'[]'::jsonb`),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("leads_dedupe_idx").on(t.dedupeKey), index("leads_status_idx").on(t.status), index("leads_kind_idx").on(t.kind)],
);

/** Every email sent to or received from a lead, so threads, follow-ups and bounces are traceable. */
export const outreachMessages = pgTable(
  "outreach_messages",
  {
    id: id(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(),
    channel: text("channel").notNull().default("email"),
    address: text("address").notNull().default(""),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull().default(""),
    messageId: text("message_id"),
    inReplyTo: text("in_reply_to"),
    status: text("status").notNull().default("sent"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("outreach_lead_idx").on(t.leadId), uniqueIndex("outreach_message_id_idx").on(t.messageId)],
);

/** Addresses and domains never to contact again: bounces, unsubscribes and the owner's own list. */
export const suppressions = pgTable("suppressions", {
  value: text("value").primaryKey(),
  reason: text("reason").notNull(),
  createdAt: createdAt(),
});

/** One run of a routine (a lead scan, the inbox check, follow-ups, the daily report), for the run log and the stuck-work monitor. */
export const growthRuns = pgTable(
  "growth_runs",
  {
    id: id(),
    routine: text("routine").notNull(),
    status: text("status").notNull().default("running"),
    summary: text("summary").notNull().default(""),
    counts: jsonb("counts").$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
    report: text("report"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("growth_runs_routine_idx").on(t.routine, t.startedAt)],
);
