// Sends a post's pictures to Canva and brings the edited ones back. An edited post always needs a new approval.
import { captureError } from "@/lib/errors";
import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { inBuffer, withPost, type Post } from "@/buffer/queue";
import { getDb, schema } from "@/db";
import type { CanvaDesign } from "@/db/schema";
import { ApiError } from "@/lib/api";
import { getSetting, setSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { renderCreative } from "@/media/template-creative";
import { REDRAW } from "@/db/upgrades";
import { createFileResource } from "@/services/resources";
import { CanvaError, editUrl, exportPages, finishImport, startImport } from "./client";
import { designFile, type DesignPage } from "./pptx";

/** The post's pictures, in order. Videos are edited in Video Studio instead. */
export const picturesOf = (post: Pick<Post, "format" | "resourceId" | "extraResourceIds">) =>
  !post.resourceId || post.format === "reel" ? [] : post.format === "carousel" ? [post.resourceId, ...post.extraResourceIds] : [post.resourceId];

const EDITABLE = ["awaiting_approval", "scheduled"];

async function load(postId: string) {
  const db = await getDb();
  const [post] = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, postId));
  if (!post) throw new ApiError(404, "Post not found.", "NOT_FOUND");
  if (!picturesOf(post).length) throw new ApiError(400, post.format === "reel" ? "A video is edited in Video Studio, not in Canva." : "This post has no picture yet.", "VALIDATION");
  return post;
}

function checkEditable(post: Post) {
  if (inBuffer(post)) throw new ApiError(400, "This post is in Buffer. Take it back before you change its pictures.", "LOCKED");
  if (!EDITABLE.includes(post.status)) throw new ApiError(400, "Only a post that is ready and has not gone out can be changed.", "LOCKED");
}

async function save(id: string, fields: Partial<Post>) {
  const db = await getDb();
  await db.update(schema.cmoPosts).set({ ...fields, updatedAt: new Date() }).where(eq(schema.cmoPosts.id, id));
}

async function filesOf(ids: string[]) {
  const db = await getDb();
  const rows = await db.select().from(schema.resources).where(inArray(schema.resources.id, ids));
  return ids.map((id) => {
    const r = rows.find((x) => x.id === id);
    if (!r?.storageKey) throw new ApiError(400, "A picture of this post is missing.", "MISSING");
    return { ...r, storageKey: r.storageKey };
  });
}

/** The post as a PowerPoint file. "layered" tells whether its text can be edited. */
export async function postDesign(post: Post): Promise<{ data: Buffer; layered: boolean }> {
  const pictures = await filesOf(picturesOf(post));
  const layered = post.creative.length === pictures.length;
  const pages: DesignPage[] = [];
  for (const [i, r] of pictures.entries()) {
    const data = await getStorage().read(r.storageKey);
    const meta = await sharp(data).metadata();
    const source = layered ? post.creative[i] : null;
    const background = source?.backgroundId ? await getStorage().read((await filesOf([source.backgroundId]))[0].storageKey) : null;
    pages.push({ width: source?.width ?? meta.width!, height: source?.height ?? meta.height!, source: source && { ...source, background }, flat: { data, type: meta.format === "jpeg" ? "jpeg" : "png" } });
  }
  return { data: await designFile(post.title, pages), layered };
}

export async function loadDesign(postId: string) {
  const post = await load(postId);
  return { ...(await postDesign(post)), ref: post.ref };
}

function readable(err: unknown): never {
  if (err instanceof CanvaError) throw new ApiError(err.kind === "temporary" ? 502 : 400, err.message, err.kind === "reconnect" ? "CANVA_CONNECT" : "CANVA");
  throw err;
}

const store = globalThis as unknown as { __pmCanvaOpening?: Set<string> };
const opening = (store.__pmCanvaOpening ??= new Set());

/** Opens the post's design, making it the first time. */
export async function openInCanva(postId: string): Promise<{ url: string }> {
  const post = await load(postId);
  if (opening.has(postId)) throw new ApiError(409, "This design is being made already. It takes a few seconds.", "BUSY");
  opening.add(postId);
  try {
    let canva: CanvaDesign | null = post.canva;
    if (canva?.id) {
      try {
        return { url: await editUrl(canva.id) };
      } catch (err) {
        if (!(err instanceof CanvaError && err.kind === "gone")) throw err;
        canva = null; // Deleted in Canva, so it is made again.
      }
    }
    checkEditable(post);
    let id: string | null = null;
    if (canva?.jobId) {
      try {
        id = await finishImport(canva.jobId);
      } catch (err) {
        if (err instanceof CanvaError && ["temporary", "reconnect"].includes(err.kind)) throw err;
        canva = null; // That attempt failed for good, so a new one starts.
      }
    }
    if (!canva?.jobId) {
      const job = await startImport(`${post.ref} ${post.title}`, (await postDesign(post)).data);
      canva = { jobId: job.id, createdAt: new Date().toISOString() };
      await save(post.id, { canva });
      id = await finishImport(job);
    }
    if (!id) throw new ApiError(504, "Canva is still reading the design. Press the button again in a minute.", "WAIT");
    await save(post.id, { canva: { id, createdAt: canva.createdAt } });
    return { url: await editUrl(id) };
  } catch (err) {
    return readable(err);
  } finally {
    opening.delete(postId);
  }
}

/** Replaces the post's pictures. The post then waits for the owner's approval, whatever it was before. */
async function replacePictures(post: Post, pages: Buffer[], from: string) {
  const carousel = post.format === "carousel";
  if (carousel ? pages.length < 2 || pages.length > 10 : pages.length !== 1) throw new ApiError(400, carousel ? `A carousel needs 2 to 10 slides. This has ${pages.length}.` : `This post shows one picture, but there are ${pages.length}. Keep one page.`, "VALIDATION");
  const old = await filesOf(picturesOf(post));
  const size = await sharp(await getStorage().read(old[0].storageKey)).metadata();
  const ready: Buffer[] = [];
  for (const page of pages) {
    // Photos from a phone carry their turn as a note, so it is applied before measuring.
    const upright = await sharp(page).rotate().toBuffer({ resolveWithObject: true }).catch(() => null);
    if (!upright) throw new ApiError(400, "That is not a picture the app can read. Use PNG or JPG.", "VALIDATION");
    const { width, height } = upright.info;
    if (Math.abs(width / height / (size.width! / size.height!) - 1) > 0.02) throw new ApiError(400, `The picture is ${width} × ${height}. This post needs the shape of ${size.width} × ${size.height}. Change the size back and try again.`, "SHAPE");
    ready.push(await sharp(upright.data).resize(size.width!, size.height!, { fit: "fill" }).flatten({ background: "#ffffff" }).jpeg({ quality: 95 }).toBuffer());
  }
  const ids: string[] = [];
  for (const [i, data] of ready.entries()) {
    // The old note says where the picture came from, which decides Instagram's AI label.
    const note = (old[i] ?? old[0]).description.replace(/ (Edited (in Canva|by you)|Drawn again with the new website address)\.$/, "");
    const file = await createFileResource({ title: old[i]?.title ?? `${old[0].title} (${i + 1})`, description: `${note} ${from}`, category: "campaign", trustLevel: "ai_draft", fileName: carousel ? `slide-${i + 1}.jpg` : "post.jpg", data, createdBy: "cmo" });
    ids.push(file.id);
  }
  // The layers describe the old pictures, so they are dropped.
  await save(post.id, { resourceId: ids[0], ...(carousel ? { extraResourceIds: ids.slice(1) } : {}), creative: [], status: "awaiting_approval", approvedAt: null });
  return ids.length;
}

async function current(postId: string) {
  if (opening.has(postId)) throw new ApiError(409, "Canva is still making this design. Try again in a minute.", "BUSY");
  const post = await load(postId);
  checkEditable(post);
  return post;
}

export async function pullFromCanva(postId: string) {
  const id = (await current(postId)).canva?.id;
  if (!id) throw new ApiError(400, "Open this post in Canva first.", "VALIDATION");
  const pages = await exportPages(id).catch(readable);
  // The export takes a while, so the post is read again before it is changed.
  return withPost(postId, async () => {
    const post = await current(postId);
    const pictures = await replacePictures(post, pages, "Edited in Canva.");
    await save(postId, { canva: { id, createdAt: post.canva?.createdAt ?? new Date().toISOString(), pulledAt: new Date().toISOString() } });
    return { pictures, ref: post.ref, missionId: post.missionId };
  });
}

/**
 * Draws a post's pictures again from their saved layers, which an update changed (the website address on them).
 * Like any changed picture, the post then waits for the owner's approval. A post without layers, in Buffer or
 * already out is left as it is.
 */
export const redrawPictures = (postId: string) =>
  withPost(postId, async () => {
    const db = await getDb();
    const [post] = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.id, postId));
    if (!post || inBuffer(post) || !EDITABLE.includes(post.status)) return false;
    if (!picturesOf(post).length || post.creative.length !== picturesOf(post).length) return false;
    const pages: Buffer[] = [];
    for (const c of post.creative) {
      const background = c.backgroundId ? await getStorage().read((await filesOf([c.backgroundId]))[0].storageKey) : null;
      pages.push(await renderCreative({ width: c.width, height: c.height, heading: c.heading, body: c.body, footer: c.footer, showLogo: c.showLogo, primaryColor: c.primary, inkColor: c.ink, background, style: c.style }));
    }
    await replacePictures(post, pages, "Drawn again with the new website address.");
    // The layers still describe the new pictures, so they are kept.
    await save(postId, { creative: post.creative, canva: null });
    return true;
  });

/** Posts an update marked to be drawn again. Each one is tried once; one that fails keeps its old picture. */
export async function redrawMarkedPosts() {
  const ids = await getSetting<string[]>(REDRAW, []);
  if (!ids.length) return 0;
  await setSetting(REDRAW, []);
  let n = 0;
  for (const id of ids) {
    try {
      if (await redrawPictures(id)) n++;
    } catch (err) {
      captureError(err, "redraw");
    }
  }
  return n;
}

export const uploadPictures = (postId: string, pages: Buffer[]) =>
  withPost(postId, async () => {
    const post = await current(postId);
    const pictures = await replacePictures(post, pages, "Edited by you.");
    // The design in Canva, if there is one, is not what the post shows now.
    await save(postId, { canva: null });
    return { pictures, ref: post.ref, missionId: post.missionId };
  });
