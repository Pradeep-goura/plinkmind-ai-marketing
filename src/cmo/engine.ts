// The AI CMO's engine. A mission moves through steps, each saved in the database so a restart loses nothing:
// planning (Ember studies the brand first) → (plan approval) → producing posts and ads → running (publishing on schedule) → reporting → done.
// The scheduler calls tick() every half minute; each call does at most one step per mission.
import { and, asc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CmoLogEntry, CmoPlan } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { LlmError } from "@/ai/llm";
import { ApiError } from "@/lib/api";
import { getCmoConfig, getSetting, getWhatsAppConfig, setSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { makeFootage } from "@/media/auto-footage";
import { findPicture } from "@/media/pictures";
import { renderCreative } from "@/media/template-creative";
import { startRender, waitForRender } from "@/media/video";
import { createFileResource } from "@/services/resources";
import { lessonsKey } from "@/ads/brand";
import { analystReport, brandOf, brandProject, copywriterDraft, reviewerCheck, strategistPlan, TEAM, type Draft } from "./agents";
import { filmAd, missionAds, nextUnfilmed, prepareBrand, writeMissionAds } from "./ember";
import { publishBlog, publishDevto } from "./blog";
import { publicMediaUrl } from "./media-link";
import { instagramInsights, publishInstagram, publishInstagramCarousel, publishLinkedIn, publishLinkedInImages } from "./social";
import { sendButtons, sendFile, sendText } from "./whatsapp";

type Mission = typeof schema.cmoMissions.$inferSelect;
type Post = typeof schema.cmoPosts.$inferSelect;

export const ACTIVE = ["planning", "replanning", "producing", "running", "reporting"];
const DONE_POST = ["published", "sent_manual", "skipped", "failed"];
const MAX_REVISIONS = 2;

export async function say(missionId: string, agent: string, text: string, opts: { to?: string; kind?: CmoLogEntry["kind"] } = {}) {
  const db = await getDb();
  const [m] = await db.select({ log: schema.cmoMissions.log }).from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
  if (!m) return;
  const entry: CmoLogEntry = { at: new Date().toISOString(), agent, text: text.slice(0, 800), ...(opts.to ? { to: opts.to } : {}), ...(opts.kind ? { kind: opts.kind } : {}) };
  await db.update(schema.cmoMissions).set({ log: [...m.log, entry].slice(-300), updatedAt: new Date() }).where(eq(schema.cmoMissions.id, missionId));
}

async function setMission(id: string, fields: Partial<Mission>) {
  const db = await getDb();
  const [row] = await db.update(schema.cmoMissions).set({ ...fields, updatedAt: new Date() }).where(eq(schema.cmoMissions.id, id)).returning();
  return row;
}

async function setPost(id: string, fields: Partial<Post>) {
  const db = await getDb();
  const [row] = await db.update(schema.cmoPosts).set({ ...fields, updatedAt: new Date() }).where(eq(schema.cmoPosts.id, id)).returning();
  return row;
}

/** WhatsApp is a convenience: if it is not set up, the work goes on and everything is visible in the app. */
const notify = (fn: () => Promise<unknown>) => fn().catch(() => {});

/** Whether the owner can be reached on WhatsApp. If not, finished work waits in the app and the log says so. */
const onWhatsApp = async () => !(await getWhatsAppConfig()).problem;

/** Long steps can outlast a tap on Pause or Stop, so the status is read again before it is changed. */
async function stillActive(id: string) {
  const db = await getDb();
  const [row] = await db.select({ status: schema.cmoMissions.status }).from(schema.cmoMissions).where(eq(schema.cmoMissions.id, id));
  return Boolean(row && ACTIVE.includes(row.status));
}

const short = (id: string) => id.slice(0, 8);
const fullCaption = (p: Pick<Post, "caption" | "hashtags">) => `${p.caption}\n\n${p.hashtags.map((h) => `#${h}`).join(" ")}`.trim();

export async function createMission(goal: string, source: "app" | "whatsapp" = "app", adProjectId: string | null = null) {
  const cfg = await getCmoConfig();
  if (!cfg.enabled) throw new ApiError(400, "The AI CMO is turned off in Settings.", "CMO_OFF");
  const db = await getDb();
  const [m] = await db.insert(schema.cmoMissions).values({ goal: goal.trim().slice(0, 1000), adProjectId, source, status: "planning" }).returning();
  await say(m.id, TEAM.cmo, `New goal: "${m.goal}". I'll have the Strategist draft a plan.`, { kind: "human" });
  await logActivity({ action: "CMO mission started", detail: m.goal.slice(0, 200), actor: source === "whatsapp" ? "whatsapp" : "user" });
  return m;
}

/** Local date and time for posting, using the offset in Settings (India by default). */
export function scheduleTime(base: Date, day: number, time: string, utcOffsetMinutes: number) {
  const local = new Date(base.getTime() + utcOffsetMinutes * 60000);
  const [h, m] = time.split(":").map(Number);
  const utc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + day, h, m) - utcOffsetMinutes * 60000;
  return new Date(utc);
}

async function plan(m: Mission, now: Date) {
  const cfg = await getCmoConfig();
  const db = await getDb();
  const adProjectId = m.status === "planning" ? await prepareBrand(m, (text, kind) => say(m.id, TEAM.ember, text, { to: TEAM.strategist, kind })) : (m.plan?.adProjectId ?? null);
  if (!(await stillActive(m.id))) return;
  const canMakeAds = Boolean((await brandProject(adProjectId))?.brand);
  await say(m.id, TEAM.strategist, m.status === "replanning" ? `Reworking the plan with your changes: "${m.feedback}"` : `Using ${TEAM.ember}'s research, past lessons and the goal to write the strategy and the plan.`, { to: TEAM.cmo });
  const p: CmoPlan = await strategistPlan({ goal: m.goal, feedback: m.status === "replanning" ? m.feedback : null, previous: m.plan, channels: cfg.channels, maxPosts: cfg.maxPostsPerMission, maxAds: canMakeAds ? cfg.maxAdsPerMission : 0, adProjectId, today: now.toISOString().slice(0, 10) });
  if (!(await stillActive(m.id))) return;
  await db.delete(schema.cmoPosts).where(and(eq(schema.cmoPosts.missionId, m.id), eq(schema.cmoPosts.status, "planned")));
  for (const post of p.posts) {
    await db.insert(schema.cmoPosts).values({ missionId: m.id, ref: post.ref, title: post.title, format: post.format, channels: post.channels, brief: post.brief, pillar: post.pillar, status: "planned" });
  }
  if (p.needs.length) {
    await db.update(schema.cmoRequests).set({ status: "closed" }).where(and(eq(schema.cmoRequests.missionId, m.id), eq(schema.cmoRequests.status, "open")));
    await db.insert(schema.cmoRequests).values({ missionId: m.id, kind: "file", question: p.needs.join("\n") });
  }
  await say(m.id, TEAM.strategist, `Plan ready: ${p.posts.length} posts (${p.posts.filter((x) => x.format === "reel").length} reels) and ${p.ads?.length ?? 0} ads. ${p.summary}${p.strategy?.bigIdea ? ` Big idea: ${p.strategy.bigIdea}` : ""}`, { to: TEAM.cmo, kind: "done" });
  const postsList = p.posts.map((x) => `${x.ref}. Day ${x.day + 1}, ${x.time}: ${x.format === "reel" ? "Reel" : "Post"} on ${x.channels.join(" + ")}: ${x.title}`).join("\n");
  const adsList = (p.ads ?? []).map((a) => `${a.ref}. ${a.format === "video" ? "Video ad" : a.format === "meme" ? "Meme ad" : "Picture ad"}: ${a.hook}`).join("\n");
  const message = `*New plan for:* ${m.goal}\n\n${p.summary}${p.strategy?.bigIdea ? `\n\n*Big idea:* ${p.strategy.bigIdea}` : ""}\n\n*Objective:* ${p.objective}\n*KPIs:* ${p.kpis.join(", ")}\n\n${postsList}${adsList ? `\n\n*Ads:*\n${adsList}` : ""}`;
  if (cfg.autonomy === "full") {
    await setMission(m.id, { plan: p, status: "producing", feedback: null, startsAt: now });
    await say(m.id, TEAM.cmo, "Approved the plan myself, as Settings allow. Team, start producing.", { kind: "done" });
    await notify(() => sendText(`${message}\n\nI've started producing it.`));
  } else {
    await setMission(m.id, { plan: p, status: "awaiting_plan", feedback: null });
    await say(m.id, TEAM.cmo, (await onWhatsApp()) ? "Sent the plan to you for approval on WhatsApp." : "The plan is waiting for your approval here.");
    await notify(() => sendButtons(`${message}`.slice(0, 1000), [{ id: `plan_ok:${m.id}`, title: "Approve plan" }, { id: `plan_change:${m.id}`, title: "Change it" }]));
  }
  if (p.needs.length) await notify(() => sendText(`To make this better, could you send me:\n${p.needs.map((n) => `• ${n}`).join("\n")}\n\nSend photos or files right here. I'll carry on in the meantime.`));
}

export async function approvePlan(missionId: string, now = new Date()) {
  const db = await getDb();
  const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
  if (!m) throw new ApiError(404, "Mission not found.", "NOT_FOUND");
  if (m.status !== "awaiting_plan") throw new ApiError(400, "This plan is not waiting for approval.", "VALIDATION");
  await setMission(m.id, { status: "producing", startsAt: now });
  await say(m.id, TEAM.cmo, "You approved the plan. Team, start producing.", { kind: "human" });
}

export async function changePlan(missionId: string, feedback: string) {
  const db = await getDb();
  const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
  if (!m) throw new ApiError(404, "Mission not found.", "NOT_FOUND");
  await setMission(m.id, { status: "replanning", feedback: feedback.slice(0, 1000) });
  await say(m.id, TEAM.cmo, `You asked for changes: "${feedback}"`, { kind: "human" });
}

/** Pictures the owner sent for this mission. They are used before AI pictures, because real photos work better. */
async function ownerPhotos(missionId: string) {
  const db = await getDb();
  const reqs = await db.select().from(schema.cmoRequests).where(eq(schema.cmoRequests.missionId, missionId));
  const ids = reqs.flatMap((r) => r.resourceIds);
  if (!ids.length) return [];
  const files = await db.select().from(schema.resources).where(inArray(schema.resources.id, ids));
  return files.filter((f) => f.mimeType?.startsWith("image/") && f.storageKey);
}

/**
 * A picture for a post: the owner's photos first, then whatever findPicture() gets.
 */
async function picture(missionId: string, index: number, prompt: string, width: number, height: number, stockQuery?: string): Promise<{ data: Buffer | null; source: string }> {
  const photos = await ownerPhotos(missionId);
  if (photos.length) return { data: await getStorage().read(photos[index % photos.length].storageKey!), source: "your photo" };
  return findPicture({ prompt, width, height, stockQuery, index });
}

/** The website and colours for this goal's posts. The owner's own company uses the colours in Settings. */
async function look(m: Mission) {
  const b = brandOf(m.plan);
  const own = b.own ? await getSetting<{ primary?: string; ink?: string }>("brand", {}) : b;
  return { site: b.site, own: b.own, primary: own.primary, ink: own.ink };
}

async function produceImage(m: Mission, post: Post, d: Draft, index: number, height = 1350) {
  await say(m.id, TEAM.designer, `Making the ${height > 1600 ? "story picture" : "picture"} for "${post.title}".`, { to: TEAM.copywriter });
  const pic = await picture(m.id, index, d.imagePrompt, 1080, height, d.stockQuery);
  const brand = await look(m);
  const png = await renderCreative({ width: 1080, height, heading: d.onImageText || post.title, footer: brand.site, background: pic.data, primaryColor: brand.primary, inkColor: brand.ink, showLogo: brand.own });
  const file = await createFileResource({ title: `CMO post: ${post.title}`, description: `Made by the AI CMO for: ${m.goal}. Picture from ${pic.source}.`, category: "campaign", trustLevel: "ai_draft", fileName: "post.png", data: png, createdBy: "cmo" });
  await say(m.id, TEAM.designer, `Picture ready, using ${pic.source}.`, { kind: "done" });
  return file.id;
}

/** A carousel: the first slide carries the hook over a picture, the rest teach one point each on the brand colour. */
async function produceCarousel(m: Mission, post: Post, d: Draft, index: number) {
  const slides = (d.slides?.length ? d.slides : [{ heading: d.onImageText || post.title, body: "" }]).slice(0, 6);
  await say(m.id, TEAM.designer, `Designing a ${slides.length}-slide carousel for "${post.title}".`, { to: TEAM.copywriter });
  const brand = await look(m);
  const cover = await picture(m.id, index, d.imagePrompt, 1080, 1350, d.stockQuery);
  const ids: string[] = [];
  for (const [i, slide] of slides.entries()) {
    const png = await renderCreative({ width: 1080, height: 1350, heading: slide.heading, body: slide.body, footer: `${brand.site} · ${i + 1}/${slides.length}`, background: i === 0 ? cover.data : null, primaryColor: brand.primary, inkColor: brand.ink, showLogo: brand.own && (i === 0 || i === slides.length - 1) });
    ids.push((await createFileResource({ title: `CMO carousel: ${post.title} (${i + 1})`, description: `Slide ${i + 1} of ${slides.length}, made by the AI CMO for: ${m.goal}.`, category: "campaign", trustLevel: "ai_draft", fileName: `slide-${i + 1}.png`, data: png, createdBy: "cmo" })).id);
  }
  await setPost(post.id, { extraResourceIds: ids.slice(1) });
  await say(m.id, TEAM.designer, `Carousel ready: ${slides.length} slides, cover picture from ${cover.source}.`, { kind: "done" });
  return ids[0];
}

const articleSlug = (title: string) => title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "article";

/** An SEO article: the text is kept on the post, and a cover picture and a Markdown copy go to the library. */
async function produceArticle(m: Mission, post: Post, d: Draft, index: number) {
  if (!d.article?.body || d.article.body.length < 400) throw new Error("The Copywriter did not write the article body.");
  const article = { title: d.article.title || post.title, description: d.article.description, body: d.article.body, tags: d.article.tags.length ? d.article.tags : post.pillar ? [post.pillar] : [], slug: articleSlug(d.article.title || post.title) };
  await say(m.id, TEAM.designer, `Making the cover for the article "${article.title}".`, { to: TEAM.copywriter });
  const pic = await picture(m.id, index, d.imagePrompt, 1000, 420, d.stockQuery);
  const brand = await look(m);
  const png = await renderCreative({ width: 1000, height: 420, heading: d.onImageText || article.title, footer: brand.site, background: pic.data, primaryColor: brand.primary, inkColor: brand.ink, showLogo: brand.own });
  const cover = await createFileResource({ title: `Article cover: ${article.title}`, description: `Cover for an AI CMO article. Picture from ${pic.source}.`, category: "campaign", trustLevel: "ai_draft", fileName: "cover.png", data: png, createdBy: "cmo" });
  const md = await createFileResource({ title: `Article: ${article.title}`, description: article.description, category: "content", trustLevel: "ai_draft", fileName: `${article.slug}.md`, data: Buffer.from(`# ${article.title}\n\n${article.body}\n`), createdBy: "cmo" });
  await setPost(post.id, { article, extraResourceIds: [md.id] });
  await say(m.id, TEAM.designer, `Article and cover ready (${article.body.split(/\s+/).length} words).`, { kind: "done" });
  return cover.id;
}

async function produceReel(m: Mission, post: Post, d: Draft, index: number) {
  const db = await getDb();
  const scenes = (d.scenes?.length ? d.scenes : [{ onScreenText: d.onImageText || post.title, aiPrompt: d.imagePrompt, durationSec: 4, stockQuery: d.stockQuery }]).slice(0, 5);
  await say(m.id, TEAM.producer, `Producing a ${scenes.length}-scene reel for "${post.title}".`, { to: TEAM.designer });
  const planScenes = [];
  for (const [i, s] of scenes.entries()) {
    // Every scene gets a still first, so the reel can always render even if no footage arrives.
    const pic = await picture(m.id, index * 5 + i, s.aiPrompt, 1080, 1920, s.stockQuery);
    let imageResourceId: string | null = null;
    if (pic.data) imageResourceId = (await createFileResource({ title: `CMO reel scene: ${post.title} ${i + 1}`, description: `Scene picture from ${pic.source}.`, category: "content", trustLevel: "ai_draft", fileName: "scene.png", data: pic.data, createdBy: "cmo" })).id;
    planScenes.push({ durationSec: Math.round(s.durationSec), voiceover: "", onScreenText: s.onScreenText, visual: s.aiPrompt, aiPrompt: s.aiPrompt, stockQuery: s.stockQuery, imageResourceId });
  }
  const plan = { objective: post.brief, audience: m.plan?.audience ?? "", concept: post.title, hook: scenes[0].onScreenText, scenes: planScenes, shotList: [], editingInstructions: "", musicSuggestion: "", socialCaption: d.caption, brand: brandOf(m.plan), callToAction: `Visit ${brandOf(m.plan).site}`, alternativeHooks: [], performanceMetrics: [] };
  const [vp] = await db.insert(schema.videoProjects).values({ title: `CMO reel: ${post.title}`, brief: post.brief, format: "vertical", status: "planned", plan: plan as never }).returning();
  await setPost(post.id, { videoProjectId: vp.id });
  let footage = "";
  if ((await getCmoConfig()).autoFootage) {
    const f = await makeFootage(vp.id, { say: (text) => say(m.id, TEAM.producer, text) });
    footage = [f.ai.length ? `${f.ai.length} AI clip${f.ai.length > 1 ? "s" : ""}` : "", f.stock.length ? `${f.stock.length} stock clip${f.stock.length > 1 ? "s" : ""}` : "", f.empty.length ? `${f.empty.length} moving still${f.empty.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(", ");
    if (f.notes.length) await say(m.id, TEAM.producer, f.notes.join(" "));
  }
  await startRender(vp.id);
  await waitForRender(vp.id);
  const [done] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, vp.id));
  if (!done?.outputResourceId) throw new Error(done?.error ?? "The reel could not be rendered.");
  await say(m.id, TEAM.producer, `Reel rendered${footage ? ` with ${footage}` : " with moving pictures"} and captions. Open it in Video Studio to swap any scene by hand.`, { kind: "done" });
  return done.outputResourceId;
}

/** Writes, reviews (the Reviewer can send it back twice) and makes the media for one post. */
async function produce(m: Mission, post: Post, cfgAutonomy: string, index: number) {
  const p = m.plan!;
  const info = { title: post.title, format: post.format, channels: post.channels, brief: post.brief, pillar: post.pillar };
  await setPost(post.id, { status: "drafting" });
  await say(m.id, TEAM.cmo, `${post.ref} "${post.title}": Copywriter, you're up.`, { to: TEAM.copywriter });
  let draft = await copywriterDraft({ post: info, plan: p });
  let revisions = 0;
  for (;;) {
    await say(m.id, TEAM.copywriter, `Draft for ${post.ref}: "${draft.caption.split("\n")[0]}"`, { to: TEAM.reviewer });
    const review = await reviewerCheck({ post: info, draft, plan: p });
    if (review.verdict === "approve" || revisions >= MAX_REVISIONS) {
      await say(m.id, TEAM.reviewer, review.verdict === "approve" ? `Approved (${review.score}/10).${review.notes.length ? ` Small notes: ${review.notes.join("; ")}` : ""}` : `Still not perfect after ${revisions} rewrites, but good enough to go (${review.score}/10). ${review.notes.join("; ")}`, { to: TEAM.copywriter, kind: "done" });
      await setPost(post.id, { reviewNotes: review.notes.join("\n") || null, revisions });
      break;
    }
    revisions++;
    await say(m.id, TEAM.reviewer, `Sending it back (${review.score}/10): ${review.notes.join("; ")}`, { to: TEAM.copywriter });
    draft = await copywriterDraft({ post: info, plan: p, notes: review.notes.join("\n"), previous: draft });
  }
  await setPost(post.id, { caption: draft.caption, linkedinText: draft.linkedinText || draft.caption, hashtags: draft.hashtags, onImageText: draft.onImageText, imagePrompt: draft.imagePrompt, scenes: draft.scenes ?? [] });
  const resourceId =
    post.format === "reel" ? await produceReel(m, post, draft, index)
    : post.format === "carousel" ? await produceCarousel(m, post, draft, index)
    : post.format === "article" ? await produceArticle(m, post, draft, index)
    : await produceImage(m, post, draft, index, post.format === "story" ? 1920 : 1350);
  const planPost = p.posts.find((x) => x.ref === post.ref);
  const cfg = await getCmoConfig();
  const at = scheduleTime(m.startsAt ?? new Date(), planPost?.day ?? 0, planPost?.time ?? "18:00", cfg.utcOffsetMinutes);
  const earliest = new Date(Date.now() + 10 * 60000);
  const scheduledAt = at < earliest ? new Date(earliest.getTime() + index * 20 * 60000) : at;
  if (cfgAutonomy === "approve_each") {
    const ready = await setPost(post.id, { resourceId, status: "awaiting_approval", scheduledAt });
    await say(m.id, TEAM.cmo, `${post.ref} is ready. ${(await onWhatsApp()) ? "Sent to you on WhatsApp for approval." : "It is waiting for your approval here."}`);
    await notify(async () => {
      await sendFile(resourceId, `${post.ref}: ${post.title}`);
      await sendButtons(`${fullCaption(ready)}`.slice(0, 1000), [{ id: `post_ok:${post.id}`, title: "Approve" }, { id: `post_skip:${post.id}`, title: "Skip" }]);
    });
  } else {
    await setPost(post.id, { resourceId, status: "scheduled", scheduledAt });
    await say(m.id, TEAM.cmo, `${post.ref} is scheduled for ${scheduledAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`, { kind: "done" });
  }
}

/** Ember's part of producing: write and draw the ads once, then film and render the video ads one per step. */
async function makeAds(m: Mission, autonomy: string): Promise<boolean> {
  const p = m.plan;
  if (!p?.ads?.length) return false;
  if (!p.adsWritten) {
    if (!(await missionAds(m.id)).length) {
      await say(m.id, TEAM.cmo, `${TEAM.ember}, make the ${p.ads.length} ads from the plan.`, { to: TEAM.ember });
      try {
        const made = await writeMissionAds(m, p);
        await say(m.id, TEAM.ember, `${made} ads written and designed. Filming the video ads next.`, { to: TEAM.cmo, kind: "done" });
      } catch (err) {
        if (isTemporary(err) || isDailyLimit(err)) throw err;
        await say(m.id, TEAM.ember, `I could not make the ads: ${err instanceof Error ? err.message : "unknown error"}. The posts go ahead.`, { to: TEAM.cmo, kind: "error" });
      }
    }
    await setMission(m.id, { plan: { ...p, adsWritten: true } });
    return true;
  }
  const next = await nextUnfilmed(m.id);
  if (next) {
    await filmAd(next.id, async (text) => void (await say(m.id, TEAM.ember, text)));
    return true;
  }
  if (autonomy === "full") {
    // Approving only makes an ad available on the Launch tab. Spending still needs the owner.
    const db = await getDb();
    await db.update(schema.ads).set({ status: "approved", updatedAt: new Date() }).where(and(eq(schema.ads.missionId, m.id), eq(schema.ads.status, "draft"), isNotNull(schema.ads.resourceId)));
  }
  return false;
}

export async function decidePost(postId: string, approve: boolean) {
  const db = await getDb();
  const [post] = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, postId));
  if (!post) throw new ApiError(404, "Post not found.", "NOT_FOUND");
  if (["published", "sent_manual"].includes(post.status)) throw new ApiError(400, "This post has already gone out.", "VALIDATION");
  if (approve && !post.resourceId) throw new ApiError(400, "This post is not finished yet.", "NOT_READY");
  await setPost(post.id, { status: approve ? "scheduled" : "skipped" });
  await say(post.missionId, TEAM.cmo, `You ${approve ? "approved" : "skipped"} ${post.ref} "${post.title}".`, { kind: "human" });
}

const SOCIAL = ["instagram", "linkedin"];

/** Sends a post to the owner on WhatsApp, with every file and the text for each channel, ready to upload. */
async function sendToOwner(post: Post, intro: string, links: string[] = []) {
  const files = post.format === "carousel" ? [post.resourceId!, ...post.extraResourceIds] : [post.resourceId!];
  await sendFile(files[0], `${intro}${post.format === "story" ? " (post it as a story)" : post.format === "carousel" ? ` (slide 1 of ${files.length})` : ""}`);
  for (const [i, id] of files.slice(1).entries()) await sendFile(id, `Slide ${i + 2} of ${files.length}`);
  if (post.format === "article" && post.extraResourceIds[0] && !links.length) await sendFile(post.extraResourceIds[0], `The article "${post.article?.title ?? post.title}" (Markdown)`);
  const link = links.length ? `\n\n${links.join("\n")}` : "";
  if (post.channels.includes("instagram") && post.format !== "story") await sendText(`*Instagram caption* (copy and paste):\n\n${fullCaption(post)}`);
  if (post.channels.includes("linkedin")) await sendText(`*LinkedIn text* (copy and paste):\n\n${post.linkedinText}${link}\n\n${post.hashtags.slice(0, 5).map((h) => `#${h}`).join(" ")}`);
}

/**
 * Posts to each channel. Articles go to dev.to and the blog by themselves; Instagram and LinkedIn follow
 * the publishing setting (posted automatically, or sent to the owner on WhatsApp to upload).
 */
export async function publish(m: Mission, post: Post, opts: { forceAuto?: boolean } = {}) {
  const cfg = await getCmoConfig();
  const db = await getDb();
  const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, post.resourceId!));
  if (!file) return setPost(post.id, { status: "failed", error: "The post's file is missing." });
  const brand = brandOf(m.plan);
  if (!brand.own) {
    // The connected accounts and the blog belong to the owner's company, so another company's work is only handed over.
    await say(m.id, TEAM.publisher, `${post.ref} is due. It is for ${brand.name}, so it is not posted on your own accounts. ${(await onWhatsApp()) ? "Sent it to you on WhatsApp to upload." : "Download it here to upload."}`, { to: TEAM.cmo });
    await notify(() => sendToOwner(post, `For ${brand.name}. Time to post ${post.ref}: ${post.title}`));
    return setPost(post.id, { status: "sent_manual", publishedAt: new Date(), error: null });
  }
  const results = { ...post.results };
  const errors: string[] = [];
  // The blog first, so dev.to can point search engines to it as the original.
  if (post.article) {
    if (post.channels.includes("blog") && !results.blog?.url) {
      try {
        const storageKey = file.storageKey;
        results.blog = await publishBlog(post.article, storageKey ? await getStorage().read(storageKey) : null);
        await say(m.id, TEAM.publisher, `Published ${post.ref} on the blog: ${results.blog.url}`, { kind: "done" });
      } catch (err) {
        errors.push(`Blog: ${(err as Error).message}`);
      }
    }
    if (post.channels.includes("devto") && !results.devto?.id) {
      try {
        const cover = (results.blog as { imageUrl?: string | null } | undefined)?.imageUrl ?? (await publicMediaUrl(file.id, "jpg", 10 * 365 * 86400000));
        results.devto = await publishDevto(post.article, cover, results.blog?.url ?? null);
        await say(m.id, TEAM.publisher, `Published ${post.ref} on dev.to: ${results.devto.url}`, { kind: "done" });
      } catch (err) {
        errors.push(`dev.to: ${(err as Error).message}`);
      }
    }
  }
  const articleLinks = [results.blog?.url, results.devto?.url].filter((u): u is string => Boolean(u));
  const social = post.channels.filter((c) => SOCIAL.includes(c));
  let manual = false;
  if (social.length && cfg.publishMode === "whatsapp" && !opts.forceAuto) {
    manual = true;
    await say(m.id, TEAM.publisher, (await onWhatsApp()) ? `${post.ref} is due. Sent it to you on WhatsApp to upload.` : `${post.ref} is due. WhatsApp is not connected, so download it here and post it, or turn on automatic posting in Settings.`, { to: TEAM.cmo });
    await notify(() => sendToOwner(post, `Time to post ${post.ref}: ${post.title}`, articleLinks));
  } else {
    for (const channel of social) {
      if (channel === "instagram" && !results.instagram?.mediaId) {
        try {
          results.instagram =
            post.format === "carousel" ? await publishInstagramCarousel([file.id, ...post.extraResourceIds], fullCaption(post).slice(0, 2200))
            : await publishInstagram(file.id, file.mimeType ?? "image/png", fullCaption(post).slice(0, 2200), { story: post.format === "story" });
          await say(m.id, TEAM.publisher, `Posted ${post.ref} on Instagram${post.format === "story" ? " stories" : ""}.${results.instagram.permalink ? ` ${results.instagram.permalink}` : ""}`, { kind: "done" });
        } catch (err) {
          errors.push(`Instagram: ${(err as Error).message}`);
        }
      }
      if (channel === "linkedin" && !results.linkedin?.postUrn) {
        try {
          const text = `${post.linkedinText}${articleLinks.length ? `\n\n${articleLinks[0]}` : ""}\n\n${post.hashtags.slice(0, 5).map((h) => `#${h}`).join(" ")}`;
          results.linkedin = post.format === "carousel" ? await publishLinkedInImages([file.id, ...post.extraResourceIds], text) : await publishLinkedIn(file.id, text);
          await say(m.id, TEAM.publisher, `Posted ${post.ref} on LinkedIn.`, { kind: "done" });
        } catch (err) {
          errors.push(`LinkedIn: ${(err as Error).message}`);
        }
      }
    }
  }
  const anyPosted = Boolean(results.instagram?.mediaId || results.linkedin?.postUrn || results.devto?.id || results.blog?.url);
  if (errors.length) {
    await say(m.id, TEAM.publisher, `Could not post ${post.ref}: ${errors.join(" | ")}`, { kind: "error" });
    // Rather than lose the post, the owner gets it to upload by hand.
    await notify(async () => {
      await sendText(`I couldn't post ${post.ref} "${post.title}" myself:\n${errors.join("\n")}\n\nHere it is to upload yourself:`);
      await sendToOwner(post, post.title, articleLinks);
    });
  } else if (!manual) {
    const links = [results.instagram?.permalink, ...articleLinks].filter(Boolean).join("\n");
    await notify(() => sendText(`✅ Posted ${post.ref} "${post.title}" on ${post.channels.join(" and ")}.${links ? `\n${links}` : ""}`));
  }
  const status = anyPosted ? "published" : manual ? "sent_manual" : "failed";
  return setPost(post.id, { results, status, publishedAt: anyPosted || manual ? new Date() : null, error: errors.join("\n") || null });
}

async function readMetrics(post: Post) {
  if (!post.results.instagram?.mediaId) return;
  try {
    const m = await instagramInsights(post.results.instagram.mediaId, post.format === "reel");
    await setPost(post.id, { metrics: { ...m, updatedAt: new Date().toISOString() } });
  } catch (err) {
    await setPost(post.id, { metrics: { updatedAt: new Date().toISOString() }, error: `Results: ${(err as Error).message}`.slice(0, 500) });
  }
}

async function report(m: Mission) {
  const db = await getDb();
  const posts = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id)).orderBy(asc(schema.cmoPosts.ref));
  await say(m.id, TEAM.analyst, "All posts are out. Reading the results.", { to: TEAM.cmo });
  const ads = await missionAds(m.id);
  const r = await analystReport({ goal: m.goal, plan: m.plan, ads: ads.map((a) => ({ hook: a.hook, format: a.format, status: a.status, metrics: a.metrics, verdict: a.verdict })), posts: posts.map((p) => ({ title: p.title, format: p.format, channels: p.channels, status: p.status, metrics: p.metrics, pillar: p.pillar })) });
  const key = lessonsKey(m.plan?.adProjectId ? await brandProject(m.plan.adProjectId) : null);
  const learnings = await getSetting<string[]>(key, []);
  await setSetting(key, [...learnings, ...r.learnings].slice(-30));
  await setMission(m.id, { status: "done", report: r.report });
  await say(m.id, TEAM.analyst, r.report, { kind: "done" });
  await notify(() => sendText(`📊 *Report: ${m.goal}*\n\n${r.report}\n\nSend me the next goal whenever you're ready.`));
}

const store = globalThis as unknown as { __pmCmoBusy?: Set<string>; __pmCmoWait?: Map<string, { until: number; tries: number }> };
const busyMissions = (store.__pmCmoBusy ??= new Set());
/** Missions waiting out a busy or down AI provider: when to try again, and how many tries so far. */
const waiting = (store.__pmCmoWait ??= new Map());

/** Waits between tries when the AI provider is busy: about 2 hours in all before the mission stops. */
export const BUSY_WAITS_MIN = [2, 5, 10, 15, 20, 30, 30];

/** A busy, rate-limited or unreachable provider usually recovers by itself, so it is waited out rather than stopping the mission. */
export function isTemporary(err: unknown) {
  if (err instanceof LlmError) return err.retriable;
  const msg = err instanceof Error ? err.message : "";
  return /\b(429|500|502|503|504|529)\b|server error|overloaded|busy|temporarily|timed? ?out|rate limit|could not reach/i.test(msg) && !/daily free limit|usage limit/i.test(msg);
}

/** The free allowance for the day is used up. Nothing is wrong with the work, so the goal waits for the reset. */
export function isDailyLimit(err: unknown) {
  return err instanceof LlmError ? err.code === "LIMIT" : err instanceof Error && /daily (free limit|ai usage limit)/i.test(err.message);
}
const DAILY_WAIT_MIN = 60;
const DAILY_TRIES = 30;

/** One step for one mission. Returns true if something was done. Two steps never run at once for the same mission. */
export async function stepMission(missionId: string, now = new Date()): Promise<boolean> {
  if (busyMissions.has(missionId)) return false;
  const wait = waiting.get(missionId);
  if (wait && now.getTime() < wait.until) return false;
  busyMissions.add(missionId);
  try {
    const did = await step(missionId, now);
    if (did && wait && waiting.get(missionId) === wait) {
      // The provider answered again.
      waiting.delete(missionId);
      await setMission(missionId, { error: null });
    }
    return did;
  } finally {
    busyMissions.delete(missionId);
  }
}

async function step(missionId: string, now: Date): Promise<boolean> {
  const db = await getDb();
  const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
  if (!m || !ACTIVE.includes(m.status)) return false;
  const cfg = await getCmoConfig();
  try {
    if (m.status === "planning" || m.status === "replanning") {
      await plan(m, now);
      return true;
    }
    const posts = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id)).orderBy(asc(schema.cmoPosts.ref));
    if (m.status === "producing") {
      const next = posts.find((p) => p.status === "planned");
      if (next) {
        try {
          await produce(m, next, cfg.autonomy, posts.indexOf(next));
        } catch (err) {
          // A busy AI provider is not this post's fault: it goes back in line and the mission waits.
          if (isTemporary(err) || isDailyLimit(err)) {
            await setPost(next.id, { status: "planned" });
            throw err;
          }
          const message = err instanceof Error ? err.message : "Production failed.";
          await setPost(next.id, { status: "failed", error: message.slice(0, 500) });
          await say(m.id, TEAM.cmo, `${next.ref} failed: ${message}. Moving on to the next one.`, { kind: "error" });
        }
        return true;
      }
      if (await makeAds(m, cfg.autonomy)) return true;
      if (!(await stillActive(m.id))) return false;
      await setMission(m.id, { status: "running" });
      const ready = posts.filter((p) => p.resourceId).length;
      const ads = (await missionAds(m.id)).filter((a) => a.resourceId);
      const videos = posts.filter((p) => p.resourceId && p.format === "reel").length + ads.filter((a) => a.videoProjectId).length;
      const made = [posts.length ? `${ready} of ${posts.length} posts` : "", ads.length ? `${ads.length} ads` : ""].filter(Boolean).join(" and ") || "0 pieces";
      const done = `${made} are ready${videos ? `, ${videos} of them finished videos` : ""}.`;
      await say(m.id, TEAM.cmo, `Everything is produced: ${done} Publisher, take it from here.`, { to: TEAM.publisher, kind: "done" });
      await notify(() => sendText(`✅ *${m.goal}*\n\n${done} Everything is in the app, with one button to download it all.${ads.length ? " The ads are waiting on the Launch tab: they only go live when you confirm a budget." : ""}`));
      return true;
    }
    if (m.status === "running") {
      const due = posts.find((p) => p.status === "scheduled" && p.scheduledAt && p.scheduledAt <= now);
      if (due) {
        await publish(m, due);
        return true;
      }
      // Instagram results are read once, a day after posting.
      const measurable = posts.find((p) => p.status === "published" && !p.metrics && p.publishedAt && now.getTime() - p.publishedAt.getTime() > 24 * 3600 * 1000);
      if (measurable) {
        await readMetrics(measurable);
        return true;
      }
      const open = posts.filter((p) => !DONE_POST.includes(p.status));
      const waitingForMetrics = posts.some((p) => p.status === "published" && !p.metrics && p.results.instagram?.mediaId);
      if (!open.length && !waitingForMetrics) {
        await setMission(m.id, { status: "reporting" });
        return true;
      }
      return false;
    }
    if (m.status === "reporting") {
      await report(m);
      return true;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Something went wrong.";
    if (isDailyLimit(err)) {
      const tries = (waiting.get(m.id)?.tries ?? 0) + 1;
      if (tries <= DAILY_TRIES) {
        waiting.set(m.id, { until: now.getTime() + DAILY_WAIT_MIN * 60000, tries });
        await setMission(m.id, { error: `Today's AI allowance is used up. The team carries on by itself when it resets. ${message}`.slice(0, 500) });
        if (tries === 1) {
          await say(m.id, TEAM.cmo, "Today's AI allowance is used up. I check every hour and carry on as soon as it resets, nothing to do for you.", { kind: "error" });
          await notify(() => sendText(`⏳ Today's AI allowance is used up, so "${m.goal}" is waiting. I carry on by myself when it resets. A backup AI provider in Settings avoids this.`));
        }
        return true;
      }
      waiting.delete(m.id);
    }
    if (isTemporary(err)) {
      const tries = (waiting.get(m.id)?.tries ?? 0) + 1;
      if (tries <= BUSY_WAITS_MIN.length) {
        const minutes = BUSY_WAITS_MIN[tries - 1];
        waiting.set(m.id, { until: now.getTime() + minutes * 60000, tries });
        await setMission(m.id, { error: `Waiting for the AI provider (try ${tries} of ${BUSY_WAITS_MIN.length}): ${message}`.slice(0, 500) });
        await say(m.id, TEAM.cmo, `The AI provider is busy (${message}). I'll try again in ${minutes} minutes, nothing to do for you.`, { kind: "error" });
        if (tries === 3) await notify(() => sendText(`⏳ The AI provider has been busy for a while, so "${m.goal}" is waiting. I keep retrying by myself for about two hours. If it stays down, choose another provider in Settings.`));
        return true;
      }
      waiting.delete(m.id);
    }
    await setMission(m.id, { status: "failed", error: message.slice(0, 500) });
    await say(m.id, TEAM.cmo, `I had to stop: ${message}`, { kind: "error" });
    await notify(() => sendText(`⚠️ The CMO had to stop "${m.goal}": ${message}\nReply "resume" to try again.`));
    return true;
  }
  return false;
}

/**
 * Keeps a goal moving from planning to the last finished video, without waiting for the scheduler between steps.
 * It stops by itself when the goal needs the owner, is published on a schedule, or waits for a busy provider.
 */
export async function drive(missionId: string) {
  const db = await getDb();
  for (let i = 0; i < 200; i++) {
    const [m] = await db.select({ status: schema.cmoMissions.status }).from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
    if (!m || !["planning", "replanning", "producing"].includes(m.status)) return;
    if (!(await stepMission(missionId))) return;
  }
}

let ticking = false;

/** Runs one step for every active mission. Called by the scheduler; overlapping calls are skipped. */
export async function tick(now = new Date()) {
  if (ticking) return;
  ticking = true;
  try {
    const db = await getDb();
    const missions = await db.select({ id: schema.cmoMissions.id }).from(schema.cmoMissions).where(inArray(schema.cmoMissions.status, ACTIVE)).orderBy(asc(schema.cmoMissions.createdAt));
    for (const m of missions) await stepMission(m.id, now);
  } finally {
    ticking = false;
  }
}

export async function setMissionState(missionId: string, action: "pause" | "resume" | "stop") {
  const db = await getDb();
  const [m] = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, missionId));
  if (!m) throw new ApiError(404, "Mission not found.", "NOT_FOUND");
  if (action === "pause" && ACTIVE.includes(m.status)) {
    await setMission(m.id, { status: "paused", feedback: m.status });
  } else if (action === "resume" && (m.status === "paused" || m.status === "failed")) {
    const posts = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id));
    const back = m.status === "paused" && m.feedback && ACTIVE.includes(m.feedback) ? m.feedback : !m.plan ? "planning" : posts.some((p) => p.status === "planned" || p.status === "drafting") || m.plan.ads?.length ? "producing" : "running";
    await db.update(schema.cmoPosts).set({ status: "planned" }).where(and(eq(schema.cmoPosts.missionId, m.id), eq(schema.cmoPosts.status, "drafting")));
    waiting.delete(m.id);
    await setMission(m.id, { status: back, feedback: null, error: null });
  } else if (action === "stop") {
    await setMission(m.id, { status: "stopped" });
  } else {
    throw new ApiError(400, `This mission cannot ${action} now.`, "VALIDATION");
  }
  await say(m.id, TEAM.cmo, `You chose to ${action} this mission.`, { kind: "human" });
}

/** Marks posts that were mid-way through production when the server stopped, so they are made again. */
export async function recoverCmo() {
  const db = await getDb();
  await db.update(schema.cmoPosts).set({ status: "planned" }).where(eq(schema.cmoPosts.status, "drafting"));
}

export async function dueCount(now = new Date()) {
  const db = await getDb();
  return (await db.select({ id: schema.cmoPosts.id }).from(schema.cmoPosts).where(and(eq(schema.cmoPosts.status, "scheduled"), lte(schema.cmoPosts.scheduledAt, now)))).length;
}

export { short };
