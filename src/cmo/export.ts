// Everything one goal produced, as one zip: the strategy, each post with its text, and each ad with its caption.
import JSZip from "jszip";
import { asc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CmoPlan } from "@/db/schema";
import { ApiError } from "@/lib/api";
import { getStorage } from "@/lib/storage";
import { missionAds } from "./ember";

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "item";
const bullets = (items: string[]) => items.map((x) => `- ${x}`).join("\n");

export function strategyMarkdown(goal: string, p: CmoPlan) {
  const s = p.strategy;
  return [
    `# Marketing strategy: ${goal}`,
    p.summary,
    s && `## What we are solving\n${s.diagnosis}`,
    s && `## Positioning\n${s.positioning}`,
    s && `## Big idea\n${s.bigIdea}`,
    `## Objective\n${p.objective}`,
    s?.audiences.length ? `## Audiences\n${s.audiences.map((a) => `- **${a.name}**: ${a.pain} We say: ${a.message}`).join("\n")}` : `## Audience\n${p.audience}`,
    s?.keyMessages.length && `## Key messages\n${bullets(s.keyMessages)}`,
    s?.competitorGaps.length && `## What competitors leave open\n${bullets(s.competitorGaps)}`,
    s?.funnel.length && `## Funnel\n${s.funnel.map((f) => `- **${f.stage}**: ${f.goal} (${f.content})`).join("\n")}`,
    `## Content pillars\n${bullets(p.pillars)}`,
    p.posts.length && `## Posts\n${p.posts.map((x) => `- **${x.ref}, day ${x.day + 1}, ${x.time}** ${x.format} on ${x.channels.join(" and ")}: ${x.title}\n  ${x.brief}`).join("\n")}`,
    p.ads?.length && `## Ads\n${p.ads.map((a) => `- **${a.ref}** ${a.format} for ${a.persona}: ${a.hook}\n  ${a.brief}`).join("\n")}`,
    `## How we measure it\n${bullets(p.kpis)}`,
    s?.experiments.length && `## Experiments\n${bullets(s.experiments)}`,
    s?.roadmap.length && `## Next weeks\n${s.roadmap.map((r) => `- **${r.when}**: ${r.focus}`).join("\n")}`,
    s?.budgetAdvice && `## Budget advice\n${s.budgetAdvice}`,
  ].filter(Boolean).join("\n\n") + "\n";
}

export async function buildMissionPack(missionId: string) {
  const db = await getDb();
  const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
  if (!m) throw new ApiError(404, "Mission not found.", "NOT_FOUND");
  const posts = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id)).orderBy(asc(schema.cmoPosts.ref));
  const ads = await missionAds(m.id);
  const ids = [...posts.flatMap((p) => [p.resourceId, ...p.extraResourceIds]), ...ads.map((a) => a.resourceId)].filter((x): x is string => Boolean(x));
  if (!ids.length) throw new ApiError(400, "Nothing is finished yet.", "NOTHING_TO_EXPORT");
  const files = new Map((await db.select().from(schema.resources).where(inArray(schema.resources.id, ids))).map((r) => [r.id, r]));
  const storage = getStorage();
  const zip = new JSZip();
  const add = async (path: string, id: string | null) => {
    const f = id ? files.get(id) : null;
    if (!f?.storageKey) return;
    zip.file(`${path}.${f.storageKey.split(".").pop()}`, await storage.read(f.storageKey));
  };
  if (m.plan) zip.file("strategy.md", strategyMarkdown(m.goal, m.plan));
  for (const p of posts.filter((x) => x.resourceId)) {
    const dir = `posts/${p.ref}-${p.format}-${slug(p.title)}`;
    await add(`${dir}/${p.extraResourceIds.length && p.format === "carousel" ? "slide-1" : p.format}`, p.resourceId);
    for (const [i, id] of p.extraResourceIds.entries()) await add(`${dir}/${p.format === "carousel" ? `slide-${i + 2}` : "article"}`, id);
    const tags = p.hashtags.slice(0, 5).map((h) => `#${h}`).join(" ");
    zip.file(`${dir}/text.txt`, `Channels: ${p.channels.join(", ")}\n${p.scheduledAt ? `Planned for: ${p.scheduledAt.toISOString().slice(0, 16).replace("T", " ")} UTC\n` : ""}\n--- Caption ---\n${p.caption}\n\n${tags}\n\n--- LinkedIn ---\n${p.linkedinText}\n`);
  }
  for (const [i, a] of ads.filter((x) => x.resourceId).entries()) {
    const dir = `ads/A${i + 1}-${a.format}-${slug(a.hook)}`;
    await add(`${dir}/ad`, a.resourceId);
    zip.file(`${dir}/text.txt`, `Audience: ${a.persona}\nAngle: ${a.angle}\n\n${a.primaryText}\n\nHeadline: ${a.headline}\nButton: ${a.cta}\n`);
  }
  return { buffer: await zip.generateAsync({ type: "nodebuffer", compression: "STORE" }), fileName: `${slug(m.goal)}.zip` };
}
