// Sessions name a user and a workspace; every API request runs inside the signed-in user's workspace.
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { ensureOwnerAccount, setSignupOpen, signUp } from "@/accounts/accounts";
import { closeMainDb, getMainDb } from "@/db/main";
import { users, workspaces } from "@/db/main-schema";
import { route, requireAdmin } from "@/lib/api";
import { createSessionToken, readSessionToken, SESSION_COOKIE, SESSION_MAX_AGE } from "@/lib/crypto";
import { proxy } from "@/proxy";
import { currentWorkspace, OWNER } from "@/workspace/context";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as me } from "@/app/api/auth/me/route";
import { GET as signupStatus, POST as signup } from "@/app/api/auth/signup/route";
import { requestWithSession, signInOwner, TEST_OWNER } from "./helpers/session";

const saved = { ...process.env };
const noParams = { params: Promise.resolve({}) } as never;
const whereAmI = route(async () => ({ id: currentWorkspace().id }));
const adminOnly = route(async () => {
  await requireAdmin();
  return { ok: true };
});

let ipCount = 0;
function post(url: string, body: unknown, ip = `10.9.0.${++ipCount}`) {
  return new NextRequest(url, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });
}
const cookieOf = (res: Response) => /pm_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? null;

async function newUser(name = "Bea") {
  await setSignupOpen(true);
  const { user, workspace } = await signUp({ name, email: `${name.toLowerCase()}-${Date.now()}@example.test`, password: "a long password" });
  return { user, workspace, token: createSessionToken({ userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion }) };
}

async function whereWith(token: string | null) {
  const res = await whereAmI(requestWithSession("http://localhost/api/x", token), noParams);
  return { status: res.status, body: await res.json() };
}

beforeEach(async () => {
  await closeMainDb();
});

afterEach(() => {
  for (const key of ["ADMIN_EMAIL", "ADMIN_PASSWORD"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

afterAll(async () => {
  await closeMainDb();
});

describe("session tokens", () => {
  it("carry the user, workspace and token version, and expire after 14 days", () => {
    const data = { userId: "6a1f6f0e-6f0a-4d38-9a39-0d9b7d0c1a11", workspaceId: OWNER.id, tokenVersion: 3 };
    const token = createSessionToken(data, 1000);
    expect(readSessionToken(token, 2000)).toEqual(data);
    expect(readSessionToken(token, 1000 + SESSION_MAX_AGE * 1000 + 1)).toBeNull();
    expect(readSessionToken(token + "x", 2000)).toBeNull();
    expect(readSessionToken(undefined)).toBeNull();
    expect(readSessionToken("")).toBeNull();
  });

  it("refuses the old single-owner token format", () => {
    const expires = String(Date.now() + 86400000);
    const old = `${expires}.${createHmac("sha256", process.env.AUTH_SECRET!).update(expires).digest("base64url")}`;
    expect(readSessionToken(old)).toBeNull();
    const res = proxy(new NextRequest("http://localhost/content", { headers: { cookie: `${SESSION_COOKIE}=${old}` } }));
    expect(res.status).toBe(307);
  });
});

describe("route() and the workspace context", () => {
  it("a request runs in the signed-in user's workspace", async () => {
    const b = await newUser("Bea");
    const { status, body } = await whereWith(b.token);
    expect(status).toBe(200);
    expect(body.id).toBe(b.workspace.id);
    expect(body.id).not.toBe(OWNER.id);
    // The owner's session runs in the owner's workspace.
    const ownerCookie = await signInOwner();
    const ownerRes = await whereAmI(new NextRequest("http://localhost/api/x", { headers: { cookie: ownerCookie } }), noParams);
    expect((await ownerRes.json()).id).toBe(OWNER.id);
  });

  it("refuses a request with no session, even where tests fall back to the owner's workspace", async () => {
    const { status, body } = await whereWith(null);
    expect(status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("refuses a forged token", async () => {
    const b = await newUser("Cam");
    // The payload changed to name the owner's workspace, signature kept.
    const [payload, signature] = b.token.split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    const forged = `${Buffer.from(JSON.stringify({ ...claims, w: OWNER.id })).toString("base64url")}.${signature}`;
    expect((await whereWith(forged)).status).toBe(401);
    // Signed with another secret.
    const other = `${payload}.${createHmac("sha256", "some-other-secret-value").update(`session.v2:${payload}`).digest("base64url")}`;
    expect((await whereWith(other)).status).toBe(401);
    // A correctly signed token for a workspace that is not the user's.
    const stolen = createSessionToken({ userId: b.user.id, workspaceId: OWNER.id, tokenVersion: 0 });
    expect((await whereWith(stolen)).status).toBe(401);
    expect((await whereWith("garbage")).status).toBe(401);
    // The proxy sends a forged cookie to the login page.
    expect(proxy(new NextRequest("http://localhost/content", { headers: { cookie: `${SESSION_COOKIE}=${forged}` } })).status).toBe(307);
    expect(proxy(new NextRequest("http://localhost/api/resources", { headers: { cookie: `${SESSION_COOKIE}=${forged}` } })).status).toBe(401);
    expect(proxy(new NextRequest("http://localhost/content", { headers: { cookie: `${SESSION_COOKIE}=${b.token}` } })).status).toBe(200);
  });

  it("refuses a token after a password reset", async () => {
    const b = await newUser("Dev");
    expect((await whereWith(b.token)).status).toBe(200);
    const db = await getMainDb();
    await db.update(users).set({ tokenVersion: 1 }).where(eq(users.id, b.user.id));
    expect((await whereWith(b.token)).status).toBe(401);
  });

  it("refuses a disabled workspace's session, and a deleted one's", async () => {
    const b = await newUser("Eli");
    const db = await getMainDb();
    await db.update(workspaces).set({ status: "disabled" }).where(eq(workspaces.id, b.workspace.id));
    expect((await whereWith(b.token)).status).toBe(401);
    await db.delete(workspaces).where(eq(workspaces.id, b.workspace.id));
    expect((await whereWith(b.token)).status).toBe(401);
  });

  it("lets only the admin past requireAdmin()", async () => {
    const b = await newUser("Fay");
    expect((await adminOnly(requestWithSession("http://localhost/api/x", b.token), noParams)).status).toBe(403);
    const ownerCookie = await signInOwner();
    expect((await adminOnly(new NextRequest("http://localhost/api/x", { headers: { cookie: ownerCookie } }), noParams)).status).toBe(200);
  });
});

describe("sign-up, login, me and logout", () => {
  it("sign-up page posts and lands in the new workspace", async () => {
    await setSignupOpen(false);
    expect(await (await signupStatus(new NextRequest("http://localhost/api/auth/signup"), noParams)).json()).toEqual({ open: false });
    const closed = await signup(post("http://localhost/api/auth/signup", { name: "Gia", email: "gia@example.test", password: "a long password" }), noParams);
    expect(closed.status).toBe(403);

    await setSignupOpen(true);
    expect(await (await signupStatus(new NextRequest("http://localhost/api/auth/signup"), noParams)).json()).toEqual({ open: true });
    const res = await signup(post("http://localhost/api/auth/signup", { name: "Gia", email: "gia@example.test", password: "a long password", company: "Gia Bakes" }), noParams);
    expect(res.status).toBe(200);
    const token = cookieOf(res);
    expect(token).toBeTruthy();
    const { status, body } = await whereWith(token);
    expect(status).toBe(200);
    expect(body.id).not.toBe(OWNER.id);

    const who = await (await me(requestWithSession("http://localhost/api/auth/me", token), noParams)).json();
    expect(who).toEqual({ name: "Gia", email: "gia@example.test", isAdmin: false, workspace: { name: "Gia Bakes", owner: false } });

    // The same email again, and a short password, are refused with plain messages.
    expect((await signup(post("http://localhost/api/auth/signup", { name: "Gia", email: "GIA@example.test", password: "a long password" }), noParams)).status).toBe(409);
    expect((await signup(post("http://localhost/api/auth/signup", { name: "Hal", email: "hal@example.test", password: "short" }), noParams)).status).toBe(400);
  });

  it("logs in with email and password into the user's own workspace", async () => {
    await signInOwner();
    const b = await newUser("Ivy");
    const res = await login(post("http://localhost/api/auth/login", { email: b.user.email, password: "a long password" }), noParams);
    expect(res.status).toBe(200);
    expect((await whereWith(cookieOf(res))).body.id).toBe(b.workspace.id);
    const wrong = await login(post("http://localhost/api/auth/login", { email: b.user.email, password: "not the password" }), noParams);
    expect(wrong.status).toBe(401);
    expect(cookieOf(wrong)).toBeNull();
  });

  it("always lets the owner in with ADMIN_EMAIL and the current ADMIN_PASSWORD", async () => {
    await signInOwner();
    process.env.ADMIN_EMAIL = TEST_OWNER.email;
    process.env.ADMIN_PASSWORD = "a-new-owner-password";
    // The old password stops working at once; the new one from .env.local works.
    const before = await login(post("http://localhost/api/auth/login", { email: TEST_OWNER.email, password: TEST_OWNER.password }), noParams);
    expect(before.status).toBe(401);
    const res = await login(post("http://localhost/api/auth/login", { email: "Owner@Example.test", password: "a-new-owner-password" }), noParams);
    expect(res.status).toBe(200);
    expect((await whereWith(cookieOf(res))).body.id).toBe(OWNER.id);
    const who = await (await me(requestWithSession("http://localhost/api/auth/me", cookieOf(res)), noParams)).json();
    expect(who).toMatchObject({ email: TEST_OWNER.email, isAdmin: true, workspace: { owner: true } });
    // The new password is now stored, so it keeps working if .env.local is cleared.
    delete process.env.ADMIN_PASSWORD;
    expect((await login(post("http://localhost/api/auth/login", { email: TEST_OWNER.email, password: "a-new-owner-password" }), noParams)).status).toBe(200);
  });

  it("a changed ADMIN_PASSWORD signs out old owner sessions and refuses the old password", async () => {
    const oldCookie = /pm_session=([^;]*)/.exec(await signInOwner())![1];
    expect((await whereWith(oldCookie)).status).toBe(200);
    process.env.ADMIN_EMAIL = TEST_OWNER.email;
    process.env.ADMIN_PASSWORD = "  a-changed-owner-password  ";
    // What the server does when it starts.
    await ensureOwnerAccount();
    expect((await whereWith(oldCookie)).status).toBe(401);
    expect((await login(post("http://localhost/api/auth/login", { email: TEST_OWNER.email, password: TEST_OWNER.password }), noParams)).status).toBe(401);
    const res = await login(post("http://localhost/api/auth/login", { email: TEST_OWNER.email, password: "a-changed-owner-password" }), noParams);
    expect(res.status).toBe(200);
    expect((await whereWith(cookieOf(res))).body.id).toBe(OWNER.id);
    // Starting again with the same settings changes nothing, so the new session keeps working.
    await ensureOwnerAccount();
    expect((await whereWith(cookieOf(res))).status).toBe(200);
  });

  it("a changed ADMIN_EMAIL is stored on the owner unless another account has it", async () => {
    await signInOwner();
    const b = await newUser("Taken");
    process.env.ADMIN_PASSWORD = TEST_OWNER.password;
    process.env.ADMIN_EMAIL = b.user.email;
    await ensureOwnerAccount();
    // b's account is left alone, and the owner keeps the old email.
    expect((await login(post("http://localhost/api/auth/login", { email: b.user.email, password: "a long password" }), noParams)).status).toBe(200);
    expect((await login(post("http://localhost/api/auth/login", { email: TEST_OWNER.email, password: TEST_OWNER.password }), noParams)).status).toBe(200);
    process.env.ADMIN_EMAIL = "New-Owner@Example.test";
    await ensureOwnerAccount();
    const res = await login(post("http://localhost/api/auth/login", { email: "new-owner@example.test", password: TEST_OWNER.password }), noParams);
    expect(res.status).toBe(200);
    expect((await whereWith(cookieOf(res))).body.id).toBe(OWNER.id);
    expect((await login(post("http://localhost/api/auth/login", { email: TEST_OWNER.email, password: TEST_OWNER.password }), noParams)).status).toBe(401);
  });

  it("says login is not set up while there is no owner account (ADMIN_EMAIL missing)", async () => {
    delete process.env.ADMIN_EMAIL;
    const res = await login(post("http://localhost/api/auth/login", { email: "who@example.test", password: "some password" }), noParams);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("ADMIN_EMAIL");
  });

  it("stops after 8 wrong tries from one address in 5 minutes", async () => {
    await signInOwner();
    const b = await newUser("Jo");
    const ip = "10.77.0.1";
    for (let i = 0; i < 8; i++) {
      expect((await login(post("http://localhost/api/auth/login", { email: b.user.email, password: "wrong password!" }, ip), noParams)).status).toBe(401);
    }
    const locked = await login(post("http://localhost/api/auth/login", { email: b.user.email, password: "a long password" }, ip), noParams);
    expect(locked.status).toBe(429);
    // Another address is not affected.
    expect((await login(post("http://localhost/api/auth/login", { email: b.user.email, password: "a long password" }), noParams)).status).toBe(200);
  });

  it("logs out by clearing the cookie, even with an old cookie", async () => {
    const res = await logout(requestWithSession("http://localhost/api/auth/logout", "1234.old", { method: "POST" }), noParams);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/pm_session=;/);
  });

  it("me needs a login", async () => {
    expect((await me(requestWithSession("http://localhost/api/auth/me", null), noParams)).status).toBe(401);
  });

  it("the proxy lets the sign-up page and its API through without a login", () => {
    expect(proxy(new NextRequest("http://localhost/signup")).status).toBe(200);
    expect(proxy(new NextRequest("http://localhost/api/auth/signup")).status).toBe(200);
    expect(proxy(new NextRequest("http://localhost/api/auth/me")).status).toBe(401);
  });
});
