// Moves approved posts into Buffer's schedule, follows them until they are out, and takes them back.
// Rule: only a post the owner approved goes to Buffer, only on the channels chosen for its company, and only once.
import { and, eq, like } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import type { BufferChannelChoice, BufferPost } from "@/db/schema";
import { ApiError } from "@/lib/api";
import { getStorage } from "@/lib/storage";
import { BufferError, bufferKey, createPost, deletePost, findPost, readPost, remindsOnly, uploadMedia } from "./client";

export type Post = typeof schema.cmoPosts.$inferSelect;
export type Choices = Record<string, BufferChannelChoice>;

export const BUFFER_NETWORKS = ["instagram", "linkedin"];
const PENDING = ["sending", "scheduled", "unknown"];
export const isPending = (b?: BufferPost) => Boolean(b && PENDING.includes(b.status));
/** Channels Buffer has, or had. These must never also be posted another way. */
export const heldByBuffer = (post: Post) => post.channels.filter((c) => isPending(post.bufferPosts[c]) || post.bufferPosts[c]?.status === "sent" || post.bufferPosts[c]?.handed);
export const inBuffer = (post: Post) => Object.values(post.bufferPosts).some(isPending);

const MIN = 60000;
const LATE_START_MIN = 5;
const GIVE_UP_MS = 3 * 24 * 60 * MIN;

/** The Buffer channels a company chose. Empty without a key. */
export async function choicesFor(adProjectId: string | null | undefined): Promise<Choices> {
  if (!adProjectId || !(await bufferKey())) return {};
  const db = await getDb();
  const [p] = await db.select({ channels: schema.adProjects.bufferChannels }).from(schema.adProjects).where(eq(schema.adProjects.id, adProjectId));
  return p?.channels ?? {};
}

/** Articles are announced with a link that only exists after they are published, so they never go through Buffer. */
export const bufferChannelsOf = (post: Post, choices: Choices) => (post.article ? [] : post.channels.filter((c) => BUFFER_NETWORKS.includes(c) && choices[c]));

const tags = (list: string[]) => list.map((h) => `#${h}`).join(" ");
export const instagramText = (p: Pick<Post, "caption" | "hashtags">) => `${p.caption}\n\n${tags(p.hashtags.slice(0, 5))}`.trim();
export const linkedinText = (p: Pick<Post, "linkedinText" | "hashtags">, link?: string) => `${p.linkedinText}${link ? `\n\n${link}` : ""}\n\n${tags(p.hashtags.slice(0, 5))}`.trim();
/** Exactly what goes out on a channel. Instagram stories have no caption. */
export function channelText(post: Post, channel: string) {
  if (channel === "linkedin") return linkedinText(post, post.trackedLinks.linkedin);
  return post.format === "story" ? "" : instagramText(post);
}

/** Whether the post shows or speaks something made by AI, so the platform's AI label is switched on. */
export async function usesAi(post: Post) {
  const db = await getDb();
  if (post.videoProjectId) {
    const [v] = await db.select({ captions: schema.videoProjects.captions }).from(schema.videoProjects).where(eq(schema.videoProjects.id, post.videoProjectId));
    const clips = await db.select({ status: schema.videoClips.status }).from(schema.videoClips).where(eq(schema.videoClips.projectId, post.videoProjectId));
    const stills = post.scenes.length ? await db.select({ title: schema.resources.title, description: schema.resources.description }).from(schema.resources).where(and(eq(schema.resources.createdBy, "cmo"), like(schema.resources.title, `CMO reel scene: ${post.title} %`))) : [];
    return Boolean(v?.captions?.length || clips.some((c) => c.status === "done") || stills.some((s) => AI_PICTURE.test(s.description)));
  }
  if (!post.resourceId) return false;
  const [file] = await db.select({ description: schema.resources.description }).from(schema.resources).where(eq(schema.resources.id, post.resourceId));
  return AI_PICTURE.test(file?.description ?? "");
}
const AI_PICTURE = /from (the AI image provider|AI Horde)/;

async function savePost(id: string, fields: Partial<Post>) {
  const db = await getDb();
  const [row] = await db.update(schema.cmoPosts).set({ ...fields, updatedAt: new Date() }).where(eq(schema.cmoPosts.id, id)).returning();
  return row;
}
async function freshPost(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, id));
  return row;
}
const saveEntry = async (id: string, channel: string, entry: BufferPost) => {
  const now = await freshPost(id);
  return savePost(id, { bufferPosts: { ...now.bufferPosts, [channel]: entry } });
};

const store = globalThis as unknown as { __pmBufferBusy?: Set<string> };
const busy = (store.__pmBufferBusy ??= new Set());

/** Runs something on a post while Buffer work on it is held back, so it cannot go out on two routes at once. */
export const postBusy = (postId: string) => busy.has(postId);
export async function withPost<T>(postId: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(postId)) throw new ApiError(409, "This post is being worked on right now. Try again in a minute.", "BUSY");
  busy.add(postId);
  try {
    return await fn();
  } finally {
    busy.delete(postId);
  }
}

const missionActive = async (id: string) => {
  const db = await getDb();
  const [m] = await db.select({ status: schema.cmoMissions.status }).from(schema.cmoMissions).where(eq(schema.cmoMissions.id, id));
  return Boolean(m && ["producing", "running", "reporting"].includes(m.status));
};

/** The post's files, ready for Buffer. Pictures are sent as JPEG, which every network takes and which is smaller. */
async function filesOf(post: Post) {
  const db = await getDb();
  const ids = post.format === "carousel" ? [post.resourceId!, ...post.extraResourceIds] : [post.resourceId!];
  const files: { data: Buffer; name: string; kind: "image" | "video" }[] = [];
  for (const id of ids) {
    const [r] = await db.select().from(schema.resources).where(eq(schema.resources.id, id));
    if (!r?.storageKey) throw new BufferError("A file of this post is missing.");
    const data = await getStorage().read(r.storageKey);
    if (r.mimeType?.startsWith("video/")) files.push({ data, name: "post.mp4", kind: "video" });
    else files.push({ data: await sharp(data).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer(), name: "post.jpg", kind: "image" });
  }
  return files;
}

export type Told = (text: string, kind?: "done" | "error") => Promise<unknown>;

/** Puts an approved post into Buffer's schedule on every chosen channel that does not have it yet. */
export async function queuePost(post: Post, choices: Choices, now: Date, tell: Told): Promise<Post> {
  if (busy.has(post.id)) return post;
  busy.add(post.id);
  try {
    const uploaded = new Map<string, { id: string; kind: "image" | "video"; alt?: string }[]>();
    const aiGenerated = await usesAi(post);
    for (const channel of bufferChannelsOf(post, choices)) {
      if (!wantsQueue(post, channel, now)) continue;
      const choice = choices[channel];
      const earliest = new Date(now.getTime() + LATE_START_MIN * MIN);
      const dueAt = post.scheduledAt && post.scheduledAt > earliest ? post.scheduledAt : earliest;
      const entry: BufferPost = { status: "sending", channelId: choice.id, channelName: choice.name, organizationId: choice.organizationId, dueAt: dueAt.toISOString(), text: channelText(post, channel), resourceId: post.resourceId!, reminder: remindsOnly({ service: channel, type: choice.type }) };
      try {
        if (!uploaded.has(choice.organizationId)) {
          const assets = [];
          for (const f of await filesOf(post)) assets.push({ id: await uploadMedia(f.data, f.name, choice.organizationId), kind: f.kind, alt: f.kind === "image" ? post.onImageText || post.title : undefined });
          uploaded.set(choice.organizationId, assets);
        }
        // Uploading can take minutes. The owner may have skipped, edited or stopped the post meanwhile.
        const current = await freshPost(post.id);
        if (!(await missionActive(post.missionId))) return current ?? post;
        if (!current || current.status !== "scheduled" || !current.approvedAt || current.resourceId !== post.resourceId || channelText(current, channel) !== entry.text || current.scheduledAt?.getTime() !== post.scheduledAt?.getTime()) return current ?? post;
        // Saved before asking, so a crash in between is noticed and looked up, never blindly repeated.
        await saveEntry(post.id, channel, entry);
        const id = await createPost({ channel: { id: choice.id, service: channel, type: choice.type }, text: entry.text, dueAt, assets: uploaded.get(choice.organizationId)!, format: post.format, aiGenerated });
        post = await saveEntry(post.id, channel, { ...entry, id, status: "scheduled" });
        await tell(`${post.ref} is in Buffer for ${choice.name}${entry.reminder ? ". Buffer will remind you on your phone to post it" : ""}.`, "done");
      } catch (err) {
        const kind = err instanceof BufferError ? err.kind : "refused";
        const error = err instanceof Error ? err.message : "Buffer did not take the post.";
        const wait = kind === "full" ? 60 : 5;
        const status = kind === "unknown" ? "unknown" : kind === "refused" ? "failed" : "waiting";
        const before = post.bufferPosts[channel];
        post = await saveEntry(post.id, channel, { ...entry, status, error, ...(status === "waiting" ? { nextTry: new Date(now.getTime() + wait * MIN).toISOString() } : { checkedAt: now.toISOString() }) });
        if (before?.error !== error) await tell(`${post.ref} for ${choice.name}: ${error}${kind === "full" ? " Buffer's schedule is full. I try again every hour." : kind === "unknown" ? " It may be in Buffer already, so I look there before trying again." : ""}`, "error");
      }
    }
    const row = await freshPost(post.id);
    if (row.status === "scheduled" && row.channels.length && row.channels.every((c) => heldByBuffer(row).includes(c))) return await savePost(row.id, { status: "in_buffer" });
    return row;
  } finally {
    busy.delete(post.id);
  }
}

function wantsQueue(post: Post, channel: string, now: Date) {
  const b = post.bufferPosts[channel];
  return !b || (b.status === "waiting" && new Date(b.nextTry ?? 0) <= now);
}
export const needsQueue = (post: Post, choices: Choices, now: Date) => post.status === "scheduled" && Boolean(post.approvedAt && post.resourceId) && bufferChannelsOf(post, choices).some((c) => wantsQueue(post, c, now));

/** When Buffer should next be asked about a channel's post. */
function checkAt(b: BufferPost) {
  const due = new Date(b.dueAt).getTime();
  const last = b.checkedAt ? new Date(b.checkedAt).getTime() : 0;
  if (b.status === "unknown") return last + 2 * MIN;
  if (b.status === "sending") return 0;
  return Math.max(due + MIN, last + (last > due + 60 * MIN ? 30 : 5) * MIN);
}
export const needsCheck = (post: Post, now: Date) => !busy.has(post.id) && ["scheduled", "in_buffer"].includes(post.status) && Object.values(post.bufferPosts).some((b) => isPending(b) && checkAt(b) <= now.getTime());

/** Asks Buffer what became of a post. */
export async function checkPost(post: Post, now: Date, tell: Told): Promise<Post> {
  for (const [channel, b] of Object.entries(post.bufferPosts)) {
    if (!isPending(b) || checkAt(b) > now.getTime()) continue;
    const next: BufferPost = { ...b, checkedAt: now.toISOString() };
    try {
      if (!b.id) {
        // The answer to "schedule this" never arrived.
        const id = await findPost({ id: b.channelId, organizationId: b.organizationId }, new Date(b.dueAt), b.text);
        if (id) Object.assign(next, { id, status: "scheduled", error: undefined });
        else if (new Date(b.dueAt).getTime() - now.getTime() > 0) Object.assign(next, { status: "waiting", nextTry: now.toISOString() });
        else Object.assign(next, { status: "failed", error: "Buffer never confirmed this post. Look in Buffer before you post it yourself." });
      } else {
        const state = await readPost(b.id);
        if (!state) Object.assign(next, { status: "failed", error: "This post was deleted in Buffer." });
        else if (state.status === "sent") {
          Object.assign(next, { status: "sent", sentAt: state.sentAt ?? now.toISOString(), link: state.externalLink ?? undefined, error: undefined });
          await tell(b.reminder && state.notificationStatus !== "markedAsPublished" ? `Buffer reminded you to post ${post.ref} on ${b.channelName}.` : `Buffer posted ${post.ref} on ${b.channelName}.${state.externalLink ? ` ${state.externalLink}` : ""}`, "done");
        } else if (state.status === "error") Object.assign(next, { status: "failed", error: state.error?.message ?? "Buffer could not post it." });
        // Moved by hand in Buffer: its time there is the one that counts.
        else if (state.dueAt) next.dueAt = state.dueAt;
      }
    } catch (err) {
      next.error = err instanceof Error ? err.message : "Buffer could not be asked.";
    }
    if (isPending(next) && now.getTime() - new Date(next.dueAt).getTime() > GIVE_UP_MS) Object.assign(next, { status: "failed", error: "Buffer has not sent this post three days after its time. Check whether the channel's queue is paused." });
    if (next.status === "failed") next.handed = true;
    if (next.status === "failed") await tell(`${post.ref} on ${b.channelName}: ${next.error}`, "error");
    post = await saveEntry(post.id, channel, next);
  }
  if (post.status === "in_buffer" && Object.values(post.bufferPosts).some((b) => b.status === "waiting")) post = await savePost(post.id, { status: "scheduled" });
  return post;
}

/**
 * Removes a post from Buffer's schedule everywhere. Refuses if a channel has already sent it,
 * because deleting in Buffer does not delete it from the network.
 */
export async function removeFromBuffer(post: Post): Promise<Post> {
  if (busy.has(post.id)) throw new ApiError(409, "This post is being sent to Buffer right now. Try again in a minute.", "BUSY");
  busy.add(post.id);
  try {
    let entries = (await freshPost(post.id)).bufferPosts;
    const out: string[] = [];
    for (const [channel, b] of Object.entries(entries)) {
      if (b.status === "sent") out.push(b.channelName);
      if (!isPending(b)) continue;
      try {
        const id = b.id ?? (await findPost({ id: b.channelId, organizationId: b.organizationId }, new Date(b.dueAt), b.text));
        if (id) {
          const state = await readPost(id);
          if (state && ["sent", "sending"].includes(state.status)) {
            out.push(b.channelName);
            continue;
          }
          if (state) await deletePost(id);
        }
      } catch (err) {
        throw new ApiError(502, `${post.ref} could not be taken out of Buffer for ${b.channelName}: ${err instanceof Error ? err.message : "unknown error"} Delete it in Buffer, or try again.`, "BUFFER");
      }
      const { [channel]: _removed, ...rest } = entries;
      entries = rest;
      await savePost(post.id, { bufferPosts: entries });
    }
    if (out.length) throw new ApiError(400, `Buffer has already posted ${post.ref} on ${out.join(" and ")}. Delete it there if you do not want it.`, "LOCKED");
    return await savePost(post.id, { bufferPosts: {} });
  } finally {
    busy.delete(post.id);
  }
}
