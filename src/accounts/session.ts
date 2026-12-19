// The login session of a request: who is logged in, and which workspace their requests run in.
import { AsyncLocalStorage } from "node:async_hooks";
import type { NextRequest, NextResponse } from "next/server";
import { readSessionToken, SESSION_COOKIE, SESSION_MAX_AGE, createSessionToken } from "@/lib/crypto";
import type { Workspace } from "@/workspace/context";
import { workspaceForSession } from "./accounts";

export type Session = { userId: string; workspace: Workspace };

// Kept on globalThis so every copy of this module shares one context.
const store = globalThis as unknown as { __pmSessionAls?: AsyncLocalStorage<Session> };
const als = (store.__pmSessionAls ??= new AsyncLocalStorage<Session>());

/**
 * The session the request's cookie carries, or null when there is none or it no longer counts:
 * forged, expired, an old format, a deleted or turned-off workspace, or a password reset since.
 */
export async function sessionFromRequest(req: NextRequest): Promise<Session | null> {
  const data = readSessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  if (!data) return null;
  const workspace = await workspaceForSession(data.userId, data.workspaceId, data.tokenVersion);
  return workspace ? { userId: data.userId, workspace } : null;
}

export function runWithSession<T>(session: Session, fn: () => Promise<T>): Promise<T> {
  return als.run(session, fn);
}

/** The logged-in session of the request this code runs for, or null (background jobs, public routes). */
export function currentSession(): Session | null {
  return als.getStore() ?? null;
}

/** Puts a fresh login cookie on the response. */
export function setSessionCookie(
  req: NextRequest,
  res: NextResponse,
  data: { userId: string; workspaceId: string; tokenVersion: number },
) {
  res.cookies.set(SESSION_COOKIE, createSessionToken(data), {
    httpOnly: true,
    sameSite: "lax",
    secure: req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}
