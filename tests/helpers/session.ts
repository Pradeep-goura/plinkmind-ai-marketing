// A real owner login for tests that call API routes: route() refuses requests without a valid session.
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { ensureOwnerAccount } from "@/accounts/accounts";
import { getMainDb } from "@/db/main";
import { users, workspaces } from "@/db/main-schema";
import { createSessionToken, SESSION_COOKIE } from "@/lib/crypto";
import { OWNER } from "@/workspace/context";

export const TEST_OWNER = { email: "owner@example.test", password: "owner-test-password" };

let ownerCookie: string | null = null;

/** Creates the owner's account in the main database if needed, and keeps a login cookie for it. */
export async function signInOwner(): Promise<string> {
  const saved = { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
  process.env.ADMIN_EMAIL = TEST_OWNER.email;
  process.env.ADMIN_PASSWORD = TEST_OWNER.password;
  try {
    await ensureOwnerAccount();
  } finally {
    if (saved.email === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = saved.email;
    if (saved.password === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = saved.password;
  }
  const db = await getMainDb();
  const [owner] = await db
    .select({ userId: users.id, tokenVersion: users.tokenVersion })
    .from(workspaces)
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .where(eq(workspaces.id, OWNER.id));
  if (!owner) throw new Error("The owner account was not created.");
  ownerCookie = `${SESSION_COOKIE}=${createSessionToken({ userId: owner.userId, workspaceId: OWNER.id, tokenVersion: owner.tokenVersion })}`;
  return ownerCookie;
}

/** A request logged in as the owner. Call `signInOwner()` first (for example in beforeAll). */
export function ownerRequest(url: string, init: ConstructorParameters<typeof NextRequest>[1] = {}): NextRequest {
  if (!ownerCookie) throw new Error("Call signInOwner() before ownerRequest().");
  const headers = new Headers(init.headers);
  headers.set("cookie", ownerCookie);
  return new NextRequest(url, { ...init, headers });
}

/** A request carrying the given cookie value as the login session. */
export function requestWithSession(url: string, token: string | null, init: ConstructorParameters<typeof NextRequest>[1] = {}): NextRequest {
  const headers = new Headers(init.headers);
  if (token) headers.set("cookie", `${SESSION_COOKIE}=${token}`);
  return new NextRequest(url, { ...init, headers });
}
