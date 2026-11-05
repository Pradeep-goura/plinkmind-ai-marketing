import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { notFound, route } from "@/lib/api";
import { campaignToPptx, downloadResponse } from "@/services/export";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const db = await getDb();
  const [campaign] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, id));
  if (!campaign) throw notFound("Campaign");
  const items = await db.select().from(schema.contentItems).where(eq(schema.contentItems.campaignId, id));
  const data = await campaignToPptx({ ...campaign, items });
  return downloadResponse(new Uint8Array(data), "application/vnd.openxmlformats-officedocument.presentationml.presentation", `${campaign.name}.pptx`);
});
