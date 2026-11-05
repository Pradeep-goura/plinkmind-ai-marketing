// The complete database structure. Run `npm run db:generate` after changing this file.
import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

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
  imageResourceId?: string | null;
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
