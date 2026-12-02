import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { getLead, updateLead, waLink } from "@/growth/engine";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const lead = await getLead(id);
  const db = await getDb();
  const messages = await db.select().from(schema.outreachMessages).where(eq(schema.outreachMessages.leadId, id)).orderBy(asc(schema.outreachMessages.createdAt));
  return { lead: { ...lead, waLink: waLink(lead.phone, lead.shortDraft || lead.draft) }, messages };
});

export const PATCH = route<{ id: string }>(async (req, { id }) => {
  const body = await parseBody(
    req,
    z.object({
      subject: z.string().max(200).optional(),
      draft: z.string().max(6000).optional(),
      shortDraft: z.string().max(1000).optional(),
      email: z.string().trim().email("Enter a valid email address.").or(z.literal("")).nullable().optional(),
      phone: z.string().trim().max(40).nullable().optional(),
      notes: z.string().max(3000).optional(),
      name: z.string().max(200).optional(),
    }),
  );
  return updateLead(id, body);
});
