import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ApiError, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { startWorkflow } from "@/orchestrator/engine";
import { applyContentAction, getContentOrThrow, updateContentBody } from "@/services/content";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const item = await getContentOrThrow(id);
  const versions = await db.select().from(schema.contentVersions).where(eq(schema.contentVersions.contentId, id)).orderBy(desc(schema.contentVersions.version));
  return { item, versions };
});

const patchSchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(200).optional(),
  body: z.string().max(500000).optional(),
  contentType: z.string().optional(),
  platform: z.string().max(80).optional(),
  audience: z.string().max(500).optional(),
  objective: z.string().max(500).optional(),
  campaignId: z.string().uuid().nullable().optional(),
  mediaResourceIds: z.array(z.string().uuid()).optional(),
});

export const PATCH = route<{ id: string }>(async (req, { id }) => {
  const body = await parseBody(req, patchSchema);
  const db = await getDb();
  let item = await getContentOrThrow(id);
  const { title, body: text, ...fields } = body;
  if ((text !== undefined && text !== item.body) || (title !== undefined && title !== item.title)) {
    item = await updateContentBody(item, title ?? item.title, text ?? item.body, "Edited by you");
  }
  if (Object.keys(fields).length) {
    [item] = await db.update(schema.contentItems).set({ ...fields, updatedAt: new Date() }).where(eq(schema.contentItems.id, id)).returning();
  }
  return item;
});

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["submit_review", "approve", "return_to_draft", "unschedule", "send_webhook", "archive", "restore", "duplicate"]) }),
  z.object({ action: z.literal("schedule"), scheduledFor: z.string().min(1, "Choose a date and time.") }),
  z.object({ action: z.literal("record_published"), url: z.string().url("Enter a full link, starting with https://").optional().or(z.literal("")) }),
  z.object({ action: z.literal("regenerate"), notes: z.string().max(2000).optional() }),
  z.object({ action: z.literal("restore_version"), version: z.number().int() }),
]);

export const POST = route<{ id: string }>(async (req, { id }) => {
  const input = await parseBody(req, actionSchema);
  if (input.action === "regenerate") {
    rateLimit("generate", 60, 60000);
    const item = await getContentOrThrow(id);
    if (!item.generationPrompt) throw new ApiError(400, "This item was written by hand, so it has no prompt to regenerate from.", "NOT_GENERATED");
    const notes = input.notes?.trim();
    const wf = await startWorkflow({
      objective: `${item.generationPrompt}${notes ? `\n\nChanges requested: ${notes}` : ""}`,
      title: `Regenerate: ${item.title}`.slice(0, 200),
      source: "regenerate",
      campaignId: item.campaignId,
      meta: { contentSpec: { contentType: item.contentType, regenerateId: item.id } },
      tasks: [{ key: "regenerate", agent_id: item.agentId ?? "seo-content", title: `Regenerate ${item.title}`.slice(0, 200), instructions: `Create a new version of this content.\n\nCurrent version:\n${item.body.slice(0, 8000)}${notes ? `\n\nChanges requested: ${notes}` : ""}`, depends_on: [], review: false }],
    });
    return { workflowId: wf.id };
  }
  if (input.action === "restore_version") {
    const db = await getDb();
    const item = await getContentOrThrow(id);
    const versions = await db.select().from(schema.contentVersions).where(eq(schema.contentVersions.contentId, id));
    const target = versions.find((v) => v.version === input.version);
    if (!target) throw new ApiError(404, "Version not found.", "NOT_FOUND");
    return updateContentBody(item, target.title, target.body, `Restored version ${target.version}`);
  }
  return applyContentAction(id, input);
});
