import { desc } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getCmoConfig, getImageConfig, getLinkedInConfig, getPublicBaseUrl, getWhatsAppConfig } from "@/lib/settings";
import { hostOf, isOwnBrand } from "@/ads/brand";
import { createMission, drive } from "@/cmo/engine";
import { instagramReady } from "@/cmo/social";
import { currentWorkspace } from "@/workspace/context";

export const GET = route(async () => {
  const db = await getDb();
  const [missions, config, wa, li, ig, image, publicUrl, brands] = await Promise.all([
    db.select().from(schema.cmoMissions).orderBy(desc(schema.cmoMissions.createdAt)).limit(30),
    getCmoConfig(),
    getWhatsAppConfig(),
    getLinkedInConfig(),
    instagramReady(),
    getImageConfig(),
    getPublicBaseUrl(),
    db.select().from(schema.adProjects).orderBy(desc(schema.adProjects.createdAt)),
  ]);
  return {
    missions: missions.map(({ log, ...m }) => ({ ...m, lastLog: log.at(-1) ?? null })),
    brands: brands.map((b) => ({ id: b.id, name: b.brand?.name ?? b.name, site: hostOf(b.url), own: isOwnBrand(b), status: b.status, ready: Boolean(b.brand) })),
    // The owner always has a company, Plinkmind, even before a website is added.
    ownWorkspace: currentWorkspace().owner,
    config,
    readiness: { whatsapp: wa.problem, instagram: ig ?? (publicUrl ? null : "Add the app's public address in Settings, under AI CMO."), linkedin: li.problem, images: image.problem ? "No image provider is set. The CMO uses free AI Horde pictures instead." : null },
  };
});

export const POST = route(async (req) => {
  rateLimit("cmo-mission", 10, 60000);
  const { goal, adProjectId } = await parseBody(req, z.object({ adProjectId: z.string().uuid().nullish(), goal: z.string().trim().min(5, "Describe the goal in a few words.").max(1000) }));
  const m = await createMission(goal, "app", adProjectId ?? null);
  void drive(m.id).catch(() => {});
  return m;
});
