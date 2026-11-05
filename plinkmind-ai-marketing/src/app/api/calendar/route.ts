import { and, eq, gte, isNotNull, lt, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ApiError, route } from "@/lib/api";

export const GET = route(async (req) => {
  const month = req.nextUrl.searchParams.get("month") ?? new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError(400, "Use a month such as 2026-11.", "VALIDATION");
  const start = new Date(`${month}-01T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 7);
  const end = new Date(`${month}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(end.getUTCDate() + 7);
  const db = await getDb();
  const fields = {
    id: schema.contentItems.id,
    title: schema.contentItems.title,
    contentType: schema.contentItems.contentType,
    platform: schema.contentItems.platform,
    approvalStatus: schema.contentItems.approvalStatus,
    publicationStatus: schema.contentItems.publicationStatus,
    scheduledFor: schema.contentItems.scheduledFor,
    publishedAt: schema.contentItems.publishedAt,
    archived: schema.contentItems.archived,
  };
  const dated = await db
    .select(fields)
    .from(schema.contentItems)
    .where(
      or(
        and(isNotNull(schema.contentItems.scheduledFor), gte(schema.contentItems.scheduledFor, start), lt(schema.contentItems.scheduledFor, end)),
        and(isNotNull(schema.contentItems.publishedAt), gte(schema.contentItems.publishedAt, start), lt(schema.contentItems.publishedAt, end)),
      ),
    );
  // Approved items with no date yet appear beside the calendar, ready to schedule.
  const unscheduled = await db
    .select(fields)
    .from(schema.contentItems)
    .where(and(eq(schema.contentItems.archived, false), eq(schema.contentItems.approvalStatus, "approved"), eq(schema.contentItems.publicationStatus, "unpublished")))
    .limit(30);
  return { dated, unscheduled };
});
