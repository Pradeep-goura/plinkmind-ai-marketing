import { z } from "zod";
import { getDb, schema } from "@/db";
import { and, desc, eq, ne } from "drizzle-orm";
import { parseBody, route } from "@/lib/api";

export const GET = route(async (req) => {
  const agentId = req.nextUrl.searchParams.get("agentId");
  const db = await getDb();
  return db.select().from(schema.conversations).where(and(ne(schema.conversations.title, "New conversation"), agentId ? eq(schema.conversations.agentId, agentId) : undefined)).orderBy(desc(schema.conversations.updatedAt)).limit(30);
});

export const POST = route(async (req) => {
  const body = await parseBody(req, z.object({ agentId: z.string(), title: z.string().trim().max(120).optional() }));
  const db = await getDb();
  const [row] = await db.insert(schema.conversations).values({ agentId: body.agentId, title: body.title || "New conversation" }).returning();
  return row;
});
