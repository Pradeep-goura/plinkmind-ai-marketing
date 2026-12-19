// Encrypts API keys saved from the Settings page, and signs login sessions.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function getAuthSecret(): string | null {
  const secret = process.env.AUTH_SECRET?.trim();
  return secret && secret.length >= 16 && !secret.startsWith("replace-") ? secret : null;
}

function encryptionKey(): Buffer {
  const secret = getAuthSecret();
  if (!secret) throw new Error("AUTH_SECRET is missing or too short. Run `npm run setup`.");
  return createHash("sha256").update(`secrets:${secret}`).digest();
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

export function decrypt(payload: string): string {
  const [iv, tag, data] = payload.split(".").map((p) => Buffer.from(p, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

const SESSION_DAYS = 14;
export const SESSION_COOKIE = "pm_session";
export const SESSION_MAX_AGE = SESSION_DAYS * 24 * 3600;

function sign(value: string, secret: string) {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

export type SessionData = { userId: string; workspaceId: string; tokenVersion: number };

// The signed text starts with a version tag, so a token in the older single-owner format never matches.
const SESSION_TAG = "session.v2:";

/** A signed login token naming the user, their workspace and their password's token version. Valid 14 days. */
export function createSessionToken(data: SessionData, now = Date.now()): string {
  const secret = getAuthSecret();
  if (!secret) throw new Error("AUTH_SECRET is missing.");
  const payload = Buffer.from(
    JSON.stringify({ u: data.userId, w: data.workspaceId, v: data.tokenVersion, e: now + SESSION_MAX_AGE * 1000 }),
  ).toString("base64url");
  return `${payload}.${sign(SESSION_TAG + payload, secret)}`;
}

/**
 * The session a token carries, or null when it is missing, forged, expired or in an old format.
 * Checks only the signature and the expiry: whether the user and workspace still allow it is checked by `route()`.
 */
export function readSessionToken(token: string | undefined | null, now = Date.now()): SessionData | null {
  const secret = getAuthSecret();
  if (!secret || !token || token.length > 1000) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, signature] = parts;
  if (!safeEqual(signature, sign(SESSION_TAG + payload, secret))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: unknown; w?: unknown; v?: unknown; e?: unknown };
    if (typeof data.u !== "string" || typeof data.w !== "string" || !Number.isInteger(data.v) || typeof data.e !== "number") return null;
    if (data.e <= now) return null;
    return { userId: data.u, workspaceId: data.w, tokenVersion: data.v as number };
  } catch {
    return null;
  }
}
