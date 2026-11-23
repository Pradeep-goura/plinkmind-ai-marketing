// Content items: create, edit, version, approve, schedule, publish and export.
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { VideoPlan } from "@/db/schema";
import { ApiError, notFound } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { webhookPublisher } from "./connectors";
import type { AgentOutput } from "@/ai/output";

type ContentRow = typeof schema.contentItems.$inferSelect;
type WorkflowRow = typeof schema.workflows.$inferSelect;
type TaskRow = typeof schema.tasks.$inferSelect;

export const CONTENT_TYPES: Record<string, string> = {
  social_post: "Post",
  carousel: "Carousel",
  video_script: "Reel or video script",
  image_brief: "Image brief",
  blog_article: "Blog article",
  landing_page: "Landing page",
  email: "Email",
  campaign_brief: "Campaign brief",
  presentation: "Presentation outline",
  infographic: "Infographic brief",
  guide: "Downloadable guide",
  content_calendar: "Content calendar",
  report: "Report",
  document: "Document",
};

function normalizeType(type: string) {
  const clean = type.toLowerCase().trim().replace(/[\s-]+/g, "_");
  return CONTENT_TYPES[clean] ? clean : "document";
}

export async function getContentOrThrow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.contentItems).where(eq(schema.contentItems.id, id));
  if (!row) throw notFound("Content");
  return row;
}

export async function createContent(input: Partial<typeof schema.contentItems.$inferInsert> & { title: string; contentType: string }) {
  const db = await getDb();
  const [row] = await db.insert(schema.contentItems).values({ ...input, contentType: normalizeType(input.contentType) }).returning();
  await db.insert(schema.contentVersions).values({ contentId: row.id, version: 1, title: row.title, body: row.body, note: "First version" });
  return row;
}

export async function updateContentBody(row: ContentRow, title: string, body: string, note: string) {
  const db = await getDb();
  const version = row.version + 1;
  const [updated] = await db.update(schema.contentItems).set({ title, body, version, updatedAt: new Date() }).where(eq(schema.contentItems.id, row.id)).returning();
  await db.insert(schema.contentVersions).values({ contentId: row.id, version, title, body, note });
  return updated;
}

function planToMarkdown(plan: NonNullable<AgentOutput["video_plan"]>) {
  const scenes = plan.scenes
    .map((s, i) => `### Scene ${i + 1} (${s.durationSec}s)\n**Visual:** ${s.visual}\n\n**Voice-over:** ${s.voiceover}\n\n**On-screen text:** ${s.onScreenText}${s.aiPrompt ? `\n\n**AI visual prompt:** ${s.aiPrompt}` : ""}`)
    .join("\n\n");
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");
  return `**Status: plan only. No video exists until it is rendered in the Video and Reels Studio.**

## Objective
${plan.objective}

## Audience
${plan.audience}

## Concept
${plan.concept}

## Opening hook
${plan.hook}

## Storyboard
${scenes}

## Shot list
${list(plan.shotList)}

## Editing instructions
${plan.editingInstructions}

## Music suggestion
${plan.musicSuggestion}

## Social caption
${plan.socialCaption}

## Call to action
${plan.callToAction}

## Alternative hooks
${list(plan.alternativeHooks)}

## Performance metrics
${list(plan.performanceMetrics)}`;
}

/** Turns task results into real content items and video plans. Runs only once per workflow. */
export async function saveWorkflowDeliverables(wf: WorkflowRow, tasks: TaskRow[]) {
  const db = await getDb();
  if (wf.meta.deliverablesSaved) return;
  const spec = wf.meta.contentSpec;
  let videoProjectId = wf.meta.videoProjectId;

  for (const task of tasks) {
    const out = task.output as AgentOutput;
    const prompt = `${wf.objective}\n\n${task.instructions}`;

    if (out.video_plan) {
      const plan = out.video_plan as VideoPlan;
      const content = await createContent({
        title: `${wf.title}: Reel plan`.slice(0, 200),
        contentType: "video_script",
        platform: "Instagram Reels",
        audience: plan.audience,
        objective: plan.objective,
        campaignId: wf.campaignId,
        body: planToMarkdown(out.video_plan),
        agentId: task.agentId,
        workflowId: wf.id,
        taskId: task.id,
        generationPrompt: prompt,
      });
      let projectId: string;
      if (videoProjectId) {
        await db.update(schema.videoProjects).set({ plan, status: "planned", contentId: content.id, updatedAt: new Date() }).where(eq(schema.videoProjects.id, videoProjectId));
        projectId = videoProjectId;
        videoProjectId = undefined;
      } else {
        const [row] = await db.insert(schema.videoProjects).values({ title: wf.title, brief: wf.objective, plan, status: "planned", contentId: content.id, workflowId: wf.id, campaignId: wf.campaignId }).returning();
        projectId = row.id;
      }
      // The storyboard gets its footage straight away, in the background, when Settings allow.
      const { getCmoConfig } = await import("@/lib/settings");
      if ((await getCmoConfig()).autoFootage) {
        const { startFootage } = await import("@/media/auto-footage");
        void startFootage(projectId);
      }
      if (spec || tasks.length === 1) continue;
    }

    if (spec) {
      const body = [out.body_markdown, ...out.deliverables.map((d) => `## ${d.title}\n\n${d.body}`)].filter(Boolean).join("\n\n");
      if (spec.regenerateId) {
        const existing = await getContentOrThrow(spec.regenerateId);
        const updated = await updateContentBody(existing, existing.title, body, "Regenerated by AI");
        await db.update(schema.contentItems).set({ approvalStatus: "draft" }).where(eq(schema.contentItems.id, updated.id));
      } else {
        await createContent({
          title: spec.title || out.deliverables[0]?.title || wf.title,
          contentType: spec.contentType,
          platform: spec.platform ?? "",
          audience: spec.audience ?? "",
          objective: spec.objective ?? "",
          campaignId: wf.campaignId,
          body,
          agentId: task.agentId,
          workflowId: wf.id,
          taskId: task.id,
          generationPrompt: prompt,
        });
      }
      continue;
    }

    for (const d of out.deliverables) {
      await createContent({ title: d.title.slice(0, 200), contentType: d.content_type, platform: d.platform, objective: wf.objective.slice(0, 300), campaignId: wf.campaignId, body: d.body, agentId: task.agentId, workflowId: wf.id, taskId: task.id, generationPrompt: prompt });
    }
  }
  if (videoProjectId) {
    await db.update(schema.videoProjects).set({ status: "failed", error: "The agent did not return a storyboard. Generate the plan again." }).where(eq(schema.videoProjects.id, videoProjectId));
  }
  await db.update(schema.workflows).set({ meta: { ...wf.meta, deliverablesSaved: true } }).where(eq(schema.workflows.id, wf.id));
}

export type ContentAction =
  | { action: "submit_review" }
  | { action: "approve" }
  | { action: "return_to_draft" }
  | { action: "schedule"; scheduledFor: string }
  | { action: "unschedule" }
  | { action: "record_published"; url?: string }
  | { action: "send_webhook" }
  | { action: "archive" }
  | { action: "restore" }
  | { action: "duplicate" };

/** Publication states only change here, and only after the action really happened. */
export async function applyContentAction(id: string, input: ContentAction) {
  const db = await getDb();
  const row = await getContentOrThrow(id);
  const save = async (fields: Partial<typeof schema.contentItems.$inferInsert>, log: string) => {
    const [updated] = await db.update(schema.contentItems).set({ ...fields, updatedAt: new Date() }).where(eq(schema.contentItems.id, id)).returning();
    await logActivity({ action: log, detail: row.title, actor: "user" });
    return updated;
  };
  const needApproved = () => {
    if (row.approvalStatus !== "approved") throw new ApiError(400, "Approve this content first.", "NOT_APPROVED");
  };

  switch (input.action) {
    case "submit_review":
      return save({ approvalStatus: "review" }, "Sent content for review");
    case "approve":
      return save({ approvalStatus: "approved" }, "Approved content");
    case "return_to_draft":
      return save({ approvalStatus: "draft", publicationStatus: row.publicationStatus === "scheduled" ? "unpublished" : row.publicationStatus, scheduledFor: row.publicationStatus === "scheduled" ? null : row.scheduledFor }, "Returned content to draft");
    case "schedule": {
      needApproved();
      const when = new Date(input.scheduledFor);
      if (Number.isNaN(when.getTime())) throw new ApiError(400, "Enter a valid date and time.", "VALIDATION");
      return save({ publicationStatus: "scheduled", scheduledFor: when }, "Scheduled content on the calendar");
    }
    case "unschedule":
      return save({ publicationStatus: "unpublished", scheduledFor: null }, "Removed content from the calendar");
    case "record_published":
      needApproved();
      return save({ publicationStatus: "published", publishedAt: new Date(), publishedVia: "manual", publishedUrl: input.url || null }, "Recorded manual publication");
    case "send_webhook": {
      needApproved();
      try {
        await webhookPublisher.send({ id: row.id, title: row.title, contentType: row.contentType, platform: row.platform, body: row.body, scheduledFor: row.scheduledFor });
      } catch (err) {
        throw new ApiError(502, err instanceof Error ? err.message : "The webhook failed.", "WEBHOOK_FAILED");
      }
      // Delivery to the automation is confirmed, but going live on the platform is not.
      return save({ publicationStatus: "handed_off", publishedVia: "webhook" }, "Sent content to publishing webhook");
    }
    case "archive":
      return save({ archived: true }, "Archived content");
    case "restore":
      return save({ archived: false }, "Restored content");
    case "duplicate": {
      const copy = await createContent({
        title: `${row.title} (copy)`.slice(0, 200),
        contentType: row.contentType,
        platform: row.platform,
        audience: row.audience,
        objective: row.objective,
        campaignId: row.campaignId,
        body: row.body,
        mediaResourceIds: row.mediaResourceIds,
        agentId: row.agentId,
        generationPrompt: row.generationPrompt,
      });
      await logActivity({ action: "Duplicated content", detail: row.title, actor: "user" });
      return copy;
    }
  }
}
