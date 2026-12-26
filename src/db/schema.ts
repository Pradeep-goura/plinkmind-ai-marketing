// The complete database structure. Run `npm run db:generate` after changing this file.
import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";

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
}, (t) => [index("conversations_agent_idx").on(t.agentId, t.updatedAt)]);

export const chatMessages = pgTable("chat_messages", {
  id: id(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").$type<"user" | "assistant" | "error">().notNull(),
  content: text("content").notNull(),
  workflowId: uuid("workflow_id"),
  createdAt: createdAt(),
}, (t) => [index("chat_messages_conversation_idx").on(t.conversationId, t.createdAt)]);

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
}, (t) => [index("workflows_campaign_idx").on(t.campaignId), index("workflows_conversation_idx").on(t.conversationId), index("workflows_created_idx").on(t.createdAt)]);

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
  (t) => [index("tasks_workflow_idx").on(t.workflowId), index("tasks_status_idx").on(t.status), index("tasks_agent_idx").on(t.agentId)],
);

export const taskDependencies = pgTable(
  "task_dependencies",
  {
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    dependsOnTaskId: uuid("depends_on_task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.dependsOnTaskId] }), index("task_dependencies_depends_idx").on(t.dependsOnTaskId)],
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
    index("resources_category_idx").on(t.category, t.updatedAt),
    index("resources_campaign_idx").on(t.campaignId),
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
}, (t) => [index("resource_versions_resource_idx").on(t.resourceId, t.version)]);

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
}, (t) => [index("content_versions_content_idx").on(t.contentId, t.version)]);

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
  /** The company the video is for, when it is not the owner's own. Its name and colours replace the Plinkmind logo. */
  brand?: BrandLook;
  /** How the on-screen text is set. */
  style?: CreativeStyle;
};

export const videoProjects = pgTable("video_projects", {
  id: id(),
  title: text("title").notNull(),
  brief: text("brief").notNull().default(""),
  format: text("format").notNull().default("vertical"),
  plan: jsonb("plan").$type<VideoPlan>(),
  status: text("status").notNull().default("planning"),
  audioResourceId: uuid("audio_resource_id"),
  /** A voice id, "none" for silent, or null to use the default voice from Settings. */
  voice: text("voice"),
  /** Captions of the last render, in seconds from the start. Empty when it had no voice-over. */
  captions: jsonb("captions").$type<{ start: number; end: number; text: string }[]>(),
  outputResourceId: uuid("output_resource_id"),
  contentId: uuid("content_id"),
  workflowId: uuid("workflow_id"),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  error: text("error"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("video_projects_campaign_idx").on(t.campaignId), index("video_projects_updated_idx").on(t.updatedAt)]);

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
    /** Which saved provider made it: 0 is the main one, 1 to 4 the backups. Empty for clips made before backups. */
    providerSlot: integer("provider_slot"),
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
  (t) => [index("metrics_date_idx").on(t.date), index("metrics_metric_idx").on(t.metric), index("metrics_campaign_idx").on(t.campaignId), index("metrics_import_idx").on(t.importId)],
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

/** "checked" is true when the company's own website was opened and read. */
export type Competitor = { name: string; url?: string; positioning?: string; checked?: boolean; instagram?: string; summary?: string; strengths?: string[]; weaknesses?: string[]; learn?: string };

export type AdResearch = {
  competitors: Competitor[];
  personas: Persona[];
  competitorAds: CompetitorAd[];
  angles: { name: string; why: string }[];
  gaps: string[];
  sources: { title: string; url: string }[];
  notes: string[];
  /** When this research was done. */
  at?: string;
  /** True when the market comparison and SWOT were made, false when they failed, missing on older research. */
  full?: boolean;
  market?: { summary: string; buyers: string; trends: string[] };
  swot?: { strengths: string[]; weaknesses: string[]; opportunities: string[]; threats: string[] };
  marketing?: { doingWell: string[]; lacking: { what: string; who: string; fix: string }[]; fixFirst: string };
  campaigns?: { who: string; what: string; why: string }[];
  position?: string;
  buyerQueries?: string[];
  leadQueries?: string[];
};

/** Whether buyers find the brand: each search is one a buyer types without knowing any company. */
export type Visibility = { at: string; asked: number; seen: number; queries: { query: string; rank: number | null; competitors: string[] }[] };
export type Lead = { name: string; url: string; why: string; opener: string };
/** What the team measures and finds again every week for one brand. */
export type BrandMarket = {
  visibility: Visibility[];
  leads: { at: string; items: Lead[]; note?: string } | null;
  reports: { at: string; text: string; numbers: { label: string; value: string }[] }[];
};

/** One line in the agent's activity feed. "user" and "agent" lines are the command chat. */
export type AgentLogEntry = { at: string; kind: "step" | "done" | "error" | "user" | "agent"; text: string };

/** A fictional AI presenter for UGC-style ads. Always disclosed as AI-generated. */
export type AiCreator = { id: string; name: string; persona: string; look: string; style: string; voice: string; portraitResourceId?: string | null };

/** Lessons kept from results, fed into every later batch. */
export type AdLearning = { at: string; kind: "winner" | "loser"; adId: string; summary: string };

/** How text is set on a picture. The typefaces are open-licence and ship with the app. */
export type CreativeLayout = "quiet" | "statement" | "editorial";
export type CreativeFont = "clean" | "serif" | "tech" | "poster";
export type CreativeStyle = { layout: CreativeLayout; font: CreativeFont };

export type InstagramKind = "image" | "carousel" | "reel";

/** What was learned from one account. "source" says what it is based on: only "api" has performance numbers. */
export type InstagramAccountStudy = {
  handle: string;
  own: boolean;
  source: "api" | "screenshots" | "none";
  followers?: number;
  postsRead: number;
  /** Posts that did clearly better than this account's usual post of the same kind. */
  standouts: { kind: InstagramKind; times: number; measure: "views" | "likes and comments"; permalink?: string }[];
  look: string;
  hooks: string[];
  formats: string[];
  whyItWorked: string[];
  note?: string;
};

/** The rules the agents follow. The owner can change every field. */
export type InstagramGuide = {
  on: boolean;
  summary: string;
  colours: string;
  typography: string;
  composition: string;
  /** Added to every picture prompt: light, setting, framing and mood. */
  pictures: string;
  captions: string;
  hooks: string[];
  formats: string[];
  reels: string[];
  avoid: string[];
  style: CreativeStyle;
  edited?: boolean;
};

export type InstagramStyle = {
  own: string;
  references: string[];
  /** Screenshots the owner uploaded. They are kept out of the library, so they never end up in a post. */
  shots: { id: string; handle: string; key: string }[];
  study: { at: string; accounts: InstagramAccountStudy[] } | null;
  guide: InstagramGuide | null;
};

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
  meta: jsonb("meta").$type<{ campaignId?: string; adsetId?: string; dailyBudget?: number; countries?: string[]; live?: boolean; syncedAt?: string; targetCpa?: number | null } | null>(),
  /** The Buffer channel this company posts on, for each network. Two companies never share one. */
  bufferChannels: jsonb("buffer_channels").$type<Record<string, BufferChannelChoice>>().notNull().default(sql`'{}'::jsonb`),
  /** The Instagram accounts this brand learns from, and the style guide made from them. */
  instagram: jsonb("instagram").$type<InstagramStyle | null>(),
  market: jsonb("market").$type<BrandMarket | null>(),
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
    /** The CMO goal this ad was made for, if any. */
    missionId: uuid("mission_id").references((): AnyPgColumn => cmoMissions.id, { onDelete: "set null" }),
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
  (t) => [index("ads_project_idx").on(t.projectId), index("ads_status_idx").on(t.status), index("ads_mission_idx").on(t.missionId)],
);

/** One line in the CMO team's conversation: which agent said what, and to whom. */
export type CmoLogEntry = { at: string; agent: string; to?: string; text: string; kind?: "info" | "done" | "error" | "human" };

export type CmoFormat = "image" | "reel" | "story" | "carousel" | "article";
export type CmoChannel = "instagram" | "linkedin" | "devto" | "blog";
export type CmoPlanPost = {
  ref: string;
  title: string;
  format: CmoFormat;
  channels: CmoChannel[];
  day: number;
  time: string;
  pillar: string;
  brief: string;
  /** Set on weekly campaigns, where every post has its own hook, angle, call to action and landing page. */
  hook?: string;
  angle?: string;
  cta?: string;
  landingUrl?: string;
  /** The two posts of the plan's A/B test. They differ in one thing only. */
  test?: "A" | "B";
};

export type CmoPlan = {
  summary: string;
  objective: string;
  audience: string;
  pillars: string[];
  kpis: string[];
  posts: CmoPlanPost[];
  needs: string[];
  /** The thinking behind the posts and ads. Plans made before this existed do not have it. */
  strategy?: CmoStrategy | null;
  /** The ads Ember makes for this goal. */
  ads?: CmoPlanAd[];
  /** The brand workspace Ember uses for this goal. */
  adProjectId?: string | null;
  /** The company this goal is for. Plans made before this existed are for the owner's own. */
  brand?: BrandLook;
  abTest?: { question: string; difference: string } | null;
  /** Set once Ember has written this plan's ads, so a restart does not write them twice. */
  adsWritten?: boolean;
};

/** Whose name, website and colours go on a piece of work. "own" is the owner's company, Plinkmind. */
export type BrandLook = { name: string; site: string; own: boolean; primary?: string; ink?: string };

export type CmoStrategy = {
  diagnosis: string;
  positioning: string;
  bigIdea: string;
  keyMessages: string[];
  audiences: { name: string; pain: string; message: string }[];
  competitorGaps: string[];
  funnel: { stage: string; goal: string; content: string }[];
  roadmap: { when: string; focus: string }[];
  experiments: string[];
  /** Advice only. The team never spends money by itself. */
  budgetAdvice: string;
};

export type CmoPlanAd = { ref: string; format: "static" | "meme" | "video"; persona: string; angle: string; hook: string; brief: string };

/** A goal given to the AI CMO, such as "grow Plinkmind's reach". The CMO plans it and runs it. */
export const cmoMissions = pgTable("cmo_missions", {
  id: id(),
  goal: text("goal").notNull(),
  /** The brand the owner picked for this goal. Empty means the team works it out from the goal. */
  adProjectId: uuid("ad_project_id").references((): AnyPgColumn => adProjects.id, { onDelete: "set null" }),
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
}, (t) => [index("cmo_missions_project_idx").on(t.adProjectId), index("cmo_missions_status_idx").on(t.status, t.createdAt)]);

export type CmoPostResult = {
  instagram?: { mediaId: string; permalink?: string; error?: string };
  linkedin?: { postUrn: string; error?: string };
  devto?: { id: number; url: string };
  blog?: { path: string; url: string };
  /** Some channels were handed to the owner to upload. */
  manual?: boolean;
};
export type BufferChannelChoice = { id: string; name: string; type: string; organizationId: string };
/** One channel's copy of a post in Buffer. "waiting": not there yet, tried again. "unknown": the answer was lost, so it is looked up first. */
export type BufferPost = {
  id?: string;
  status: "sending" | "scheduled" | "waiting" | "unknown" | "sent" | "failed";
  channelId: string;
  channelName: string;
  organizationId: string;
  dueAt: string;
  text: string;
  resourceId: string;
  /** Buffer only reminds the owner to post, as on a personal Instagram profile. */
  reminder?: boolean;
  sentAt?: string;
  link?: string;
  error?: string;
  /** It failed after Buffer had it, so it may be out already. The app never posts it another way by itself. */
  handed?: boolean;
  nextTry?: string;
  checkedAt?: string;
};
/** What one picture of a post was made from, so it can be opened as an editable design. */
export type CreativeSource = { width: number; height: number; heading: string; body?: string; footer?: string; primary?: string; ink?: string; showLogo: boolean; backgroundId: string | null; /** Missing on pictures made before the premium layouts. */ style?: CreativeStyle };
/** The post's design in Canva. With only a jobId, Canva was still reading the file when the app stopped waiting. */
export type CanvaDesign = { id?: string; jobId?: string; createdAt: string; pulledAt?: string };
/** A long article for dev.to and the blog: Markdown body, tags and a short description for search results. */
export type CmoArticle = { title: string; description: string; body: string; tags: string[]; slug: string };
/** The Reviewer's judgement before posting, not a promise. */
export type Virality = { score: number; why: string; boost: string };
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
    /** One tracked website link per channel, so a visit can be traced back to this post. Weekly campaigns only. */
    trackedLinks: jsonb("tracked_links").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    status: text("status").notNull().default("planned"),
    reviewNotes: text("review_notes"),
    revisions: integer("revisions").notNull().default(0),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    results: jsonb("results").$type<CmoPostResult>().notNull().default(sql`'{}'::jsonb`),
    /** How each picture was made, in slide order. Empty when its layers are not known. */
    creative: jsonb("creative").$type<CreativeSource[]>().notNull().default(sql`'[]'::jsonb`),
    canva: jsonb("canva").$type<CanvaDesign | null>(),
    /** The post in Buffer, for each channel that goes through it. */
    bufferPosts: jsonb("buffer_posts").$type<Record<string, BufferPost>>().notNull().default(sql`'{}'::jsonb`),
    /** When the owner approved this post. Only approved posts go to Buffer. */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    metrics: jsonb("metrics").$type<CmoPostMetrics | null>(),
    virality: jsonb("virality").$type<Virality | null>(),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("cmo_posts_mission_idx").on(t.missionId), index("cmo_posts_status_idx").on(t.status, t.scheduledAt)],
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
}, (t) => [index("cmo_requests_mission_idx").on(t.missionId)]);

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
}, (t) => [index("wa_messages_wa_id_idx").on(t.waId), index("wa_messages_status_idx").on(t.status)]);

/** What a company sells, to whom and how, worked out from its website. Written to business_profile.json too. */
export type BusinessProfile = {
  valueProposition: string;
  positioning: string;
  products: { name: string; description: string; price: string }[];
  /** Only prices that really appear on the website. */
  pricing: { tier: string; price: string; includes: string }[];
  icps: { name: string; role: string; trigger: string; pains: string[]; objections: string[]; goals: string[] }[];
  voice: { traits: string[]; say: string[]; avoid: string[] };
  palette: { primary: string; ink: string; accent?: string };
  fonts: string[];
};

export type SeoPage = { url: string; title: string; titleLength: number; descriptionLength: number; h1: number; words: number; imagesWithoutAlt: number; images: number; canonical: boolean; noindex: boolean; structuredData: string[] };
export type SeoIssue = { level: "high" | "medium" | "low"; problem: string; fix: string; pages: string[] };
/** Measured from the pages by code, never guessed by the AI. Rankings and speed are not measured here. */
export type AnswerCheck = { area: "AEO" | "GEO" | "AIO"; label: string; ok: boolean; fix: string };
/** Text the owner can paste into their website. */
export type SiteFixes = { title: string; description: string; h1: string; answer: string; faq: { q: string; a: string }[] };
export type SeoBaseline = { /** Missing on checks made before AI search was looked at. */ answers?: AnswerCheck[]; fixes?: SiteFixes; score: number; pages: SeoPage[]; issues: SeoIssue[]; robots: boolean; sitemap: boolean; https: boolean };
export type FunnelFacts = { prices: boolean; form: boolean; email: boolean; phone: boolean; whatsapp: boolean; booking: boolean; checkout: boolean; newsletter: boolean; testimonials: boolean; analytics: string[] };
export type FunnelGap = { stage: string; gap: string; fix: string };

export const businessProfiles = pgTable(
  "business_profiles",
  {
    id: id(),
    adProjectId: uuid("ad_project_id").notNull().references(() => adProjects.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    profile: jsonb("profile").$type<BusinessProfile>().notNull(),
    seo: jsonb("seo").$type<SeoBaseline>().notNull(),
    funnel: jsonb("funnel").$type<FunnelFacts>().notNull(),
    funnelGaps: jsonb("funnel_gaps").$type<FunnelGap[]>().notNull().default(sql`'[]'::jsonb`),
    notes: jsonb("notes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("business_profiles_project_idx").on(t.adProjectId)],
);

export type OpportunityKind = "high_intent" | "tripwire" | "reactivation" | "urgency" | "comparison" | "other";
export type Evidence = { title: string; url?: string; detail: string };

/** A way to earn money soon, scored by the app (not by the AI) from impact, confidence, ease and days to revenue. */
export const opportunities = pgTable(
  "opportunities",
  {
    id: id(),
    adProjectId: uuid("ad_project_id").notNull().references(() => adProjects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: text("kind").$type<OpportunityKind>().notNull(),
    summary: text("summary").notNull().default(""),
    offer: text("offer").notNull().default(""),
    audience: text("audience").notNull().default(""),
    impact: integer("impact").notNull(),
    confidence: integer("confidence").notNull(),
    ease: integer("ease").notNull(),
    daysToRevenue: integer("days_to_revenue").notNull(),
    score: doublePrecision("score").notNull(),
    evidence: jsonb("evidence").$type<Evidence[]>().notNull().default(sql`'[]'::jsonb`),
    /** open, used, rejected, or old once a newer list replaced it. */
    status: text("status").notNull().default("open"),
    createdAt: createdAt(),
  },
  (t) => [index("opportunities_project_idx").on(t.adProjectId, t.status)],
);

/** One campaign per company per week. The database refuses a second one while the first still counts. */
export const weeklyCampaigns = pgTable(
  "weekly_campaigns",
  {
    id: id(),
    adProjectId: uuid("ad_project_id").notNull().references(() => adProjects.id, { onDelete: "cascade" }),
    missionId: uuid("mission_id").references(() => cmoMissions.id, { onDelete: "cascade" }),
    opportunityId: uuid("opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
    /** Monday of the week, such as 2026-12-14, in the posting time zone. */
    weekStart: text("week_start").notNull(),
    weekId: text("week_id").notNull(),
    /** planning, awaiting_approval, approved, done, rejected, stopped or pivoted. */
    status: text("status").notNull().default("planning"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("one_campaign_per_week").on(t.adProjectId, t.weekStart).where(sql`status NOT IN ('rejected', 'stopped', 'pivoted')`),
    index("weekly_campaigns_mission_idx").on(t.missionId),
    index("weekly_campaigns_opportunity_idx").on(t.opportunityId),
  ],
);

/** Every decision the owner made on a weekly campaign, so later weeks can learn from them. */
export const cmoDecisions = pgTable(
  "cmo_decisions",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => weeklyCampaigns.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"approve" | "reject" | "override" | "feedback">().notNull(),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("cmo_decisions_campaign_idx").on(t.campaignId)],
);

/** One row that was deleted, with the table it came from. */
export type TrashRow = { table: string; row: Record<string, unknown> };
/** A row that only pointed at something deleted: which column to point back when it is restored. */
export type TrashLink = { table: string; id: string; column: string; value: string };

/** Things the user deleted. They can be put back for 30 days (src/services/trash.ts). */
export const trash = pgTable("trash", {
  id: id(),
  kind: text("kind").notNull(),
  label: text("label").notNull(),
  rows: jsonb("rows").$type<TrashRow[]>().notNull(),
  links: jsonb("links").$type<TrashLink[]>().notNull().default(sql`'[]'::jsonb`),
  /** Stored files to remove once it is gone for good. */
  files: jsonb("files").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: createdAt(),
}, (t) => [index("trash_created_idx").on(t.createdAt)]);
