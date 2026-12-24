// The Instagram accounts a brand learns from: its own, up to 10 references, and the owner's screenshots of them.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import type { InstagramStyle } from "@/db/schema";
import { ApiError } from "@/lib/api";
import { getStorage } from "@/lib/storage";

export const MAX_REFERENCES = 10;
export const MAX_SHOTS = 6;
const MAX_SHOT_BYTES = 15 * 1024 * 1024;

export const EMPTY: InstagramStyle = { own: "", references: [], shots: [], study: null, guide: null };

/** Pages on instagram.com that are not accounts. */
const NOT_ACCOUNTS = ["p", "reel", "reels", "tv", "stories", "explore", "accounts", "direct"];

/** Reads a username from a link, "@name" or a plain name. Returns null when it is none of these. */
export function parseHandle(input: string): string | null {
  let s = input.trim();
  const link = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([^/?#]+)/i.exec(s);
  if (link) s = link[1];
  s = s.replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/.test(s) || s.includes("..")) return null;
  return link && NOT_ACCOUNTS.includes(s) ? null : s;
}

function handleOrThrow(input: string) {
  const handle = parseHandle(input);
  if (!handle) throw new ApiError(400, `"${input.slice(0, 80)}" is not an Instagram account. Use a profile link, such as instagram.com/yourbrand, or the username.`, "VALIDATION");
  return handle;
}

/** Checks both lists. The brand's own account is never also a reference. */
export function readAccounts(own: string, references: string[]) {
  const mine = own.trim() ? handleOrThrow(own) : "";
  const refs = [...new Set(references.filter((r) => r.trim()).map(handleOrThrow))].filter((r) => r !== mine);
  if (refs.length > MAX_REFERENCES) throw new ApiError(400, `Add at most ${MAX_REFERENCES} reference accounts.`, "VALIDATION");
  return { own: mine, references: refs };
}

/** Changes the saved style from its newest state, so an upload and a finished study never undo each other. */
export async function changeStyle(projectId: string, change: (now: InstagramStyle) => InstagramStyle): Promise<InstagramStyle> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ instagram: schema.adProjects.instagram }).from(schema.adProjects).where(eq(schema.adProjects.id, projectId)).for("update");
    if (!row) throw new ApiError(404, "Brand not found.", "NOT_FOUND");
    const next = change({ ...EMPTY, ...row.instagram });
    await tx.update(schema.adProjects).set({ instagram: next, updatedAt: new Date() }).where(eq(schema.adProjects.id, projectId));
    return next;
  });
}

const removeFiles = (keys: string[]) => Promise.all(keys.map((k) => getStorage().remove(k).catch(() => {})));

/** Saves the accounts. Screenshots of an account that was taken off the list are deleted. */
export async function saveAccounts(projectId: string, own: string, references: string[]) {
  const accounts = readAccounts(own, references);
  const keep = new Set([accounts.own, ...accounts.references].filter(Boolean));
  let gone: string[] = [];
  const saved = await changeStyle(projectId, (now) => {
    gone = now.shots.filter((s) => !keep.has(s.handle)).map((s) => s.key);
    return { ...now, ...accounts, shots: now.shots.filter((s) => keep.has(s.handle)) };
  });
  await removeFiles(gone);
  return saved;
}

export async function addShots(projectId: string, handleInput: string, files: Buffer[]) {
  const handle = handleOrThrow(handleInput);
  if (!files.length) throw new ApiError(400, "Choose at least one screenshot.", "VALIDATION");
  const ready: Buffer[] = [];
  for (const f of files) {
    if (f.length > MAX_SHOT_BYTES) throw new ApiError(400, "A screenshot can be at most 15 MB.", "FILE_TOO_LARGE");
    // Drawn again as a plain JPEG, which also drops anything hidden in the file, such as a location.
    const jpeg = await sharp(f).rotate().resize(1600, 2400, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 86 }).toBuffer().catch(() => null);
    if (!jpeg) throw new ApiError(400, "That is not a picture the app can read. Use PNG, JPG or WebP.", "VALIDATION");
    ready.push(jpeg);
  }
  const shots: InstagramStyle["shots"] = [];
  try {
    for (const data of ready) shots.push({ id: randomUUID(), handle, key: await getStorage().save(data, "jpg") });
    return await changeStyle(projectId, (now) => {
      if (![now.own, ...now.references].includes(handle)) throw new ApiError(400, `Save @${handle} in the list first, then add its screenshots.`, "VALIDATION");
      if (now.shots.filter((s) => s.handle === handle).length + shots.length > MAX_SHOTS) throw new ApiError(400, `Keep at most ${MAX_SHOTS} screenshots for each account. Remove one first.`, "VALIDATION");
      return { ...now, shots: [...now.shots, ...shots] };
    });
  } catch (err) {
    await removeFiles(shots.map((s) => s.key));
    throw err;
  }
}

export async function removeShot(projectId: string, shotId: string) {
  let gone: string[] = [];
  const saved = await changeStyle(projectId, (now) => {
    gone = now.shots.filter((s) => s.id === shotId).map((s) => s.key);
    return { ...now, shots: now.shots.filter((s) => s.id !== shotId) };
  });
  await removeFiles(gone);
  return saved;
}

/** Deletes a brand's screenshots. Called when the brand is deleted. */
export const removeAllShots = (style: InstagramStyle | null) => removeFiles((style?.shots ?? []).map((s) => s.key));
