// Time-limited public links to single library files. Instagram must download posts from a public address,
// so a link names one file, can be read for a short time only, and is signed so it cannot be guessed or changed.
import { createHmac, timingSafeEqual } from "node:crypto";
import { getAuthSecret } from "@/lib/crypto";
import { getPublicBaseUrl } from "@/lib/settings";
import { OWNER, currentWorkspace, isWorkspaceId } from "@/workspace/context";

const sign = (value: string) => createHmac("sha256", `${getAuthSecret()}:public-media`).update(value).digest("base64url");

/** A link names one file of one workspace (`w`), signed so neither can be changed. */
export function mediaToken(resourceId: string, format: "original" | "jpg" = "original", ttlMs = 6 * 3600 * 1000, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ r: resourceId, f: format, e: now + ttlMs, w: currentWorkspace().id })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readMediaToken(token: string, now = Date.now()): { resourceId: string; format: "original" | "jpg"; workspaceId: string } | null {
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { r: string; f: "original" | "jpg"; e: number; w?: unknown };
    if (typeof data.e !== "number" || data.e < now) return null;
    // Links made before workspaces existed carry no `w`. They were all the owner's, and some are already with
    // Instagram, so they keep opening the owner's file.
    const workspaceId = data.w === undefined ? OWNER.id : data.w;
    if (typeof workspaceId !== "string" || !(workspaceId === OWNER.id || isWorkspaceId(workspaceId))) return null;
    return { resourceId: data.r, format: data.f === "jpg" ? "jpg" : "original", workspaceId };
  } catch {
    return null;
  }
}

export async function publicMediaUrl(resourceId: string, format: "original" | "jpg" = "original", ttlMs?: number) {
  const base = await getPublicBaseUrl();
  if (!base) return null;
  return `${base}/api/public/media/${mediaToken(resourceId, format, ttlMs)}${format === "jpg" ? "/post.jpg" : ""}`;
}
