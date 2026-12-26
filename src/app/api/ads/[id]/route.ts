import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { getImageConfig, getLimits, getMetaConfig, firstReadyVideo } from "@/lib/settings";
import { getProject, syncVideoAds } from "@/ads/generate";
import { recoverAdProjects } from "@/ads/projects";
import { moveToTrash } from "@/services/trash";
import { latestProfile } from "@/cmo/weekly/profile";
import { abOutcome } from "@/market/ab";
import { flowOf } from "@/market/flow";
import { searchKind } from "@/market/search";
import { brandPosts } from "@/market/weekly";
import { linkProblem } from "@/instagram/read";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  await recoverAdProjects();
  await syncVideoAds(id);
  const project = await getProject(id);
  const db = await getDb();
  const [ads, meta, image, video, limits, search, profile, work] = await Promise.all([
    db.select().from(schema.ads).where(eq(schema.ads.projectId, id)).orderBy(asc(schema.ads.createdAt)),
    getMetaConfig(),
    getImageConfig(),
    firstReadyVideo().then((x) => x.cfg),
    getLimits(),
    searchKind(),
    latestProfile(id),
    brandPosts(id),
  ]);
  const compared = ads.filter((a) => a.metrics?.impressions).length;
  return {
    project,
    ads,
    flow: flowOf(project, profile, work.missions, work.posts, compared),
    website: profile && { seo: profile.seo, funnelGaps: profile.funnelGaps, at: profile.createdAt },
    tests: work.missions.map((m) => abOutcome(m.plan, work.posts.filter((x) => x.missionId === m.id))?.text).filter(Boolean),
    rated: work.posts.filter((x) => x.virality).slice(0, 12).map((x) => ({ id: x.id, title: x.title, format: x.format, virality: x.virality, metrics: x.metrics })),
    setup: {
      meta: { ready: !meta.problem, problem: meta.problem, hasToken: Boolean(meta.accessToken) },
      instagramLinks: linkProblem(meta),
      aiImages: !image.problem,
      aiVideo: !video.problem,
      webSearch: search === "live",
      maxDailyAdBudget: limits.maxDailyAdBudget,
    },
  };
});

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  const p = await getProject(id);
  const undo = await moveToTrash({ table: "ad_projects", id, kind: "Brand", label: p.brand?.name ?? p.name, files: (p.instagram?.shots ?? []).map((s) => s.key) });
  await logActivity({ action: "Ads project deleted", detail: `${p.name}. Ads already in Meta are not changed.`, actor: "user" });
  return { ok: true, undo };
});
