import { desc } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getCmoConfig, getImageConfig, getLinkedInConfig, getPublicBaseUrl, getWhatsAppConfig } from "@/lib/settings";
import { createMission, stepMission } from "@/cmo/engine";
import { instagramReady } from "@/cmo/social";

export const GET = route(async () => {
  const db = await getDb();
  const [missions, config, wa, li, ig, image, publicUrl] = await Promise.all([
    db.select().from(schema.cmoMissions).orderBy(desc(schema.cmoMissions.createdAt)).limit(30),
    getCmoConfig(),
    getWhatsAppConfig(),
    getLinkedInConfig(),
    instagramReady(),
    getImageConfig(),
    getPublicBaseUrl(),
  ]);
  return {
    missions: missions.map(({ log, ...m }) => ({ ...m, lastLog: log.at(-1) ?? null })),
    config,
    readiness: { whatsapp: wa.problem, instagram: ig ?? (publicUrl ? null : "Add the app's public address in Settings, under AI CMO."), linkedin: li.problem, images: image.problem ? "No image provider is set. The CMO uses free AI Horde pictures instead." : null },
  };
});

export const POST = route(async (req) => {
  rateLimit("cmo-mission", 10, 60000);
  const { goal } = await parseBody(req, z.object({ goal: z.string().trim().min(5, "Describe the goal in a few words.").max(1000) }));
  const m = await createMission(goal, "app");
  void stepMission(m.id).catch(() => {});
  return m;
});
