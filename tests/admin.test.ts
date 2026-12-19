// The admin page's API: only the admin may use it; it opens sign-up, resets passwords and turns workspaces off.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { activeWorkspaces, logIn, setSignupOpen, signUp } from "@/accounts/accounts";
import { closeMainDb, getMainDb } from "@/db/main";
import { users, workspaces } from "@/db/main-schema";
import { route } from "@/lib/api";
import { createSessionToken } from "@/lib/crypto";
import { OWNER, workspaceDir } from "@/workspace/context";
import { GET as adminGet, PATCH as adminPatch } from "@/app/api/admin/route";
import { POST as adminAction } from "@/app/api/admin/[userId]/[action]/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { ownerRequest, requestWithSession, signInOwner } from "./helpers/session";

const noParams = { params: Promise.resolve({}) } as never;
const actionParams = (userId: string, action: string) => ({ params: Promise.resolve({ userId, action }) }) as never;
const ping = route(async () => ({ ok: true }));

let n = 0;
async function newUser(name = "Bea") {
  await setSignupOpen(true);
  const email = `${name.toLowerCase()}-${Date.now()}-${++n}@example.test`;
  const { user, workspace } = await signUp({ name, email, password: "a long password" });
  return { user, workspace, email, token: createSessionToken({ userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion }) };
}

function asOwner(url: string, method = "GET", body?: unknown) {
  return ownerRequest(url, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

function asUser(token: string, url: string, method = "GET", body?: unknown) {
  return requestWithSession(url, token, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

let ip = 0;
function signupRequest(email: string) {
  return new NextRequest("http://localhost/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.7.0.${++ip}` },
    body: JSON.stringify({ name: "Newcomer", email, password: "a long password" }),
  });
}

beforeEach(async () => {
  await signInOwner();
});

afterAll(async () => {
  await closeMainDb();
});

describe("admin API", () => {
  it("only the admin can open the admin API", async () => {
    const b = await newUser("Bea");
    const other = await newUser("Cy");
    const tries = [
      await adminGet(asUser(b.token, "http://localhost/api/admin"), noParams),
      await adminPatch(asUser(b.token, "http://localhost/api/admin", "PATCH", { signupOpen: true }), noParams),
      await adminAction(asUser(b.token, `http://localhost/api/admin/${other.user.id}/disable`, "POST"), actionParams(other.user.id, "disable")),
      await adminAction(asUser(b.token, `http://localhost/api/admin/${other.user.id}/reset-password`, "POST"), actionParams(other.user.id, "reset-password")),
    ];
    for (const res of tries) {
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("FORBIDDEN");
      expect(body.workspaces).toBeUndefined();
      expect(body.temporaryPassword).toBeUndefined();
    }
    // Nothing changed for the other user.
    expect((await ping(asUser(other.token, "http://localhost/api/x"), noParams)).status).toBe(200);
    // No login at all: 401.
    expect((await adminGet(requestWithSession("http://localhost/api/admin", null), noParams)).status).toBe(401);
  });

  it("lists workspaces without password hashes or tokens", async () => {
    const b = await newUser("Dana");
    mkdirSync(path.join(workspaceDir({ id: b.workspace.id, owner: false }), "files"), { recursive: true });
    writeFileSync(path.join(workspaceDir({ id: b.workspace.id, owner: false }), "files", "a.txt"), "x".repeat(1234));
    const res = await adminGet(asOwner("http://localhost/api/admin"), noParams);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.signupOpen).toBe("boolean");
    const row = body.workspaces.find((w: { id: string }) => w.id === b.workspace.id);
    expect(row).toMatchObject({ name: "Dana", ownerEmail: b.email, status: "active", userId: b.user.id, isOwner: false });
    expect(row.storageBytes).toBeGreaterThanOrEqual(1234);
    expect(typeof row.createdAt).toBe("string");
    expect(typeof row.lastActiveAt).toBe("string");
    const owner = body.workspaces.find((w: { id: string }) => w.id === OWNER.id);
    expect(owner.isOwner).toBe(true);
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/passwordHash|password_hash|scrypt|tokenVersion/i);
  });

  it("opening sign-up lets new users in", async () => {
    let res = await adminPatch(asOwner("http://localhost/api/admin", "PATCH", { signupOpen: false }), noParams);
    expect(res.status).toBe(200);
    expect((await res.json()).signupOpen).toBe(false);
    res = await signup(signupRequest(`closed-${Date.now()}@example.test`), noParams);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("SIGNUP_CLOSED");

    res = await adminPatch(asOwner("http://localhost/api/admin", "PATCH", { signupOpen: true }), noParams);
    expect((await res.json()).signupOpen).toBe(true);
    expect((await (await adminGet(asOwner("http://localhost/api/admin"), noParams)).json()).signupOpen).toBe(true);
    res = await signup(signupRequest(`open-${Date.now()}@example.test`), noParams);
    expect(res.status).toBe(200);

    // A bad body is refused.
    res = await adminPatch(asOwner("http://localhost/api/admin", "PATCH", { signupOpen: "yes" }), noParams);
    expect(res.status).toBe(400);
  });

  it("a reset password logs the user out everywhere", async () => {
    const b = await newUser("Eli");
    const otherDevice = createSessionToken({ userId: b.user.id, workspaceId: b.workspace.id, tokenVersion: b.user.tokenVersion });
    expect((await ping(asUser(b.token, "http://localhost/api/x"), noParams)).status).toBe(200);

    const res = await adminAction(asOwner(`http://localhost/api/admin/${b.user.id}/reset-password`, "POST"), actionParams(b.user.id, "reset-password"));
    expect(res.status).toBe(200);
    const { temporaryPassword } = await res.json();
    expect(typeof temporaryPassword).toBe("string");
    expect(temporaryPassword.length).toBeGreaterThanOrEqual(10);
    expect(temporaryPassword).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
    // A password in the answer must not be kept by a browser or proxy cache.
    expect(res.headers.get("cache-control")).toBe("no-store");

    expect((await ping(asUser(b.token, "http://localhost/api/x"), noParams)).status).toBe(401);
    expect((await ping(asUser(otherDevice, "http://localhost/api/x"), noParams)).status).toBe(401);
    await expect(logIn(b.email, "a long password")).rejects.toMatchObject({ code: "BAD_LOGIN" });
    const again = await logIn(b.email, temporaryPassword);
    expect(again.user.id).toBe(b.user.id);
    expect(again.user.tokenVersion).toBe(b.user.tokenVersion + 1);
  });

  it("the owner's workspace cannot be disabled", async () => {
    const db = await getMainDb();
    const [owner] = await db.select({ userId: workspaces.ownerUserId }).from(workspaces).where(eq(workspaces.id, OWNER.id));
    const [before] = await db.select({ tokenVersion: users.tokenVersion }).from(users).where(eq(users.id, owner.userId));
    for (const action of ["disable", "reset-password"]) {
      const res = await adminAction(asOwner(`http://localhost/api/admin/${owner.userId}/${action}`, "POST"), actionParams(owner.userId, action));
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("OWNER_PROTECTED");
    }
    const [row] = await db.select({ status: workspaces.status }).from(workspaces).where(eq(workspaces.id, OWNER.id));
    expect(row.status).toBe("active");
    const [user] = await db.select({ tokenVersion: users.tokenVersion }).from(users).where(eq(users.id, owner.userId));
    // The admin's own session still works.
    expect((await ping(asOwner("http://localhost/api/x"), noParams)).status).toBe(200);
    expect(user.tokenVersion).toBe(before.tokenVersion);
  });

  it("disabling a workspace signs its user out and stops its background work; enabling lets them back in", async () => {
    const b = await newUser("Fay");
    let res = await adminAction(asOwner(`http://localhost/api/admin/${b.user.id}/disable`, "POST"), actionParams(b.user.id, "disable"));
    expect(res.status).toBe(200);
    expect((await ping(asUser(b.token, "http://localhost/api/x"), noParams)).status).toBe(401);
    await expect(logIn(b.email, "a long password")).rejects.toMatchObject({ code: "WORKSPACE_DISABLED" });
    expect((await activeWorkspaces()).map((w) => w.id)).not.toContain(b.workspace.id);
    const listed = (await (await adminGet(asOwner("http://localhost/api/admin"), noParams)).json()).workspaces;
    expect(listed.find((w: { id: string }) => w.id === b.workspace.id).status).toBe("disabled");

    res = await adminAction(asOwner(`http://localhost/api/admin/${b.user.id}/enable`, "POST"), actionParams(b.user.id, "enable"));
    expect(res.status).toBe(200);
    const again = await logIn(b.email, "a long password");
    expect(again.workspace.status).toBe("active");
    // The old cookie stays signed out: disabling raised the token version.
    expect((await ping(asUser(b.token, "http://localhost/api/x"), noParams)).status).toBe(401);
  });

  it("refuses unknown users and actions", async () => {
    const unknown = "6a1f6f0e-6f0a-4d38-9a39-0d9b7d0c1a11";
    let res = await adminAction(asOwner(`http://localhost/api/admin/${unknown}/disable`, "POST"), actionParams(unknown, "disable"));
    expect(res.status).toBe(404);
    res = await adminAction(asOwner("http://localhost/api/admin/not-a-uuid/disable", "POST"), actionParams("not-a-uuid", "disable"));
    expect(res.status).toBe(404);
    const b = await newUser("Gus");
    res = await adminAction(asOwner(`http://localhost/api/admin/${b.user.id}/delete`, "POST"), actionParams(b.user.id, "delete"));
    expect(res.status).toBe(404);
  });
});
