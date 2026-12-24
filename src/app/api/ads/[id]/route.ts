import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { getImageConfig, getLimits, getMetaConfig, getTavilyKey, firstReadyVideo } from "@/lib/settings";
import { getProject, syncVideoAds } from "@/ads/generate";
import { recoverAdProjects } from "@/ads/projects";
import { removeAllShots } from "@/instagram/accounts";
import { linkProblem } from "@/instagram/read";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  await recoverAdProjects();
  await syncVideoAds(id);
  const project = await getProject(id);
  const db = await getDb();
  const [ads, meta, image, video, limits, tavily] = await Promise.all([
    db.select().from(schema.ads).where(eq(schema.ads.projectId, id)).orderBy(asc(schema.ads.createdAt)),
    getMetaConfig(),
    getImageConfig(),
    firstReadyVideo().then((x) => x.cfg),
    getLimits(),
    getTavilyKey(),
  ]);
  return {
    project,
    ads,
    setup: {
      meta: { ready: !meta.problem, problem: meta.problem, hasToken: Boolean(meta.accessToken) },
      instagramLinks: linkProblem(meta),
      aiImages: !image.problem,
      aiVideo: !video.problem,
      webSearch: Boolean(tavily),
      maxDailyAdBudget: limits.maxDailyAdBudget,
    },
  };
});

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  const p = await getProject(id);
  const db = await getDb();
  await db.delete(schema.adProjects).where(eq(schema.adProjects.id, id));
  await removeAllShots(p.instagram);
  await logActivity({ action: "Ads project deleted", detail: `${p.name}. Ads already in Meta are not changed.`, actor: "user" });
  return { ok: true };
});
