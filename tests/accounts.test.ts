// Users and workspaces live in a small main database, apart from each workspace's own data.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb } from "@/db";
import { closeMainDb, getMainDb } from "@/db/main";
import { users, workspaces } from "@/db/main-schema";
import { checkPassword, hashPassword } from "@/accounts/passwords";
import { ensureOwnerAccount, getSignupOpen, logIn, setSignupOpen, signUp, workspaceForSession } from "@/accounts/accounts";
import { ApiError } from "@/lib/api";
import { OWNER } from "@/workspace/context";

const saved = { ...process.env };

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err = await p.then(
    () => null,
    (e) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

beforeEach(async () => {
  // Each test starts with an empty main database in memory.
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

describe("main database", () => {
  it("keeps its data in its own folder and closes with closeDb", async () => {
    // Its own folder: other test files delete the shared test folders while this one runs.
    const dir = path.join(tmpdir(), `pm-main-${randomUUID()}`);
    process.env.DATABASE_URL = "";
    process.env.MAIN_PGLITE_DIR = dir;
    try {
      await setSignupOpen(true);
      await closeDb();
      expect(await getSignupOpen()).toBe(true);
    } finally {
      await closeMainDb();
      process.env.DATABASE_URL = saved.DATABASE_URL;
      delete process.env.MAIN_PGLITE_DIR;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("passwords", () => {
  it("hashes and checks passwords", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).not.toContain("correct horse battery");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await checkPassword("correct horse battery", hash)).toBe(true);
    expect(await checkPassword("correct horse batterY", hash)).toBe(false);
    expect(await checkPassword("", hash)).toBe(false);
    // A fresh salt each time.
    expect(await hashPassword("correct horse battery")).not.toBe(hash);
    // A damaged hash never matches and never throws.
    expect(await checkPassword("correct horse battery", "nonsense")).toBe(false);
    expect(await checkPassword("correct horse battery", "scrypt$16384$8$1$AAAA$")).toBe(false);
  });
});

describe("accounts", () => {
  const person = { name: "Asha", email: "Asha@Example.com ", password: "long enough pw", company: "Asha Foods" };

  it("signs up only while sign-up is open", async () => {
    expect(await getSignupOpen()).toBe(false);
    const closed = await apiError(signUp(person));
    expect(closed.status).toBe(403);
    expect(closed.code).toBe("SIGNUP_CLOSED");

    await setSignupOpen(true);
    expect(await getSignupOpen()).toBe(true);
    const short = await apiError(signUp({ ...person, password: "123456789" }));
    expect(short.status).toBe(400);

    const { user, workspace } = await signUp(person);
    expect(user.email).toBe("asha@example.com");
    expect(user.name).toBe("Asha");
    expect(user.isAdmin).toBe(false);
    expect(workspace.name).toBe("Asha Foods");
    expect(workspace.isOwner).toBe(false);
    expect(workspace.status).toBe("active");
    expect(workspace.ownerUserId).toBe(user.id);
    expect(workspace.id).toMatch(/^[0-9a-f-]{36}$/);
    // The stored record keeps only a hash.
    expect(JSON.stringify(user)).not.toContain("long enough pw");

    await setSignupOpen(false);
    expect(await getSignupOpen()).toBe(false);
    expect((await apiError(signUp({ ...person, email: "other@example.com" }))).code).toBe("SIGNUP_CLOSED");
  });

  it("refuses a taken email in any letter case", async () => {
    await setSignupOpen(true);
    await signUp(person);
    const taken = await apiError(signUp({ ...person, email: "  ASHA@example.COM" }));
    expect(taken.status).toBe(409);
    expect(taken.code).toBe("EMAIL_TAKEN");
    const db = await getMainDb();
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await db.select().from(workspaces)).toHaveLength(1);
  });

  it("logs in with the right password only", async () => {
    await setSignupOpen(true);
    const { user, workspace } = await signUp(person);

    const ok = await logIn("ASHA@example.com", "long enough pw");
    expect(ok.user.id).toBe(user.id);
    expect(ok.workspace.id).toBe(workspace.id);

    for (const [email, password] of [
      ["asha@example.com", "long enough pW"],
      ["nobody@example.com", "long enough pw"],
      ["asha@example.com", ""],
    ]) {
      const bad = await apiError(logIn(email, password));
      expect(bad.status).toBe(401);
      expect(bad.code).toBe("BAD_LOGIN");
    }

    // A session is good only for its own user, workspace and token version.
    expect(await workspaceForSession(user.id, workspace.id, user.tokenVersion)).toEqual({ id: workspace.id, owner: false, name: workspace.name });
    expect(await workspaceForSession(user.id, workspace.id, user.tokenVersion + 1)).toBeNull();
    expect(await workspaceForSession(user.id, "owner", user.tokenVersion)).toBeNull();
    expect(await workspaceForSession("00000000-0000-4000-8000-000000000000", workspace.id, 0)).toBeNull();
    expect(await workspaceForSession("not-a-uuid", workspace.id, 0)).toBeNull();
  });

  it("creates the owner once from ADMIN_EMAIL and links the existing database", async () => {
    process.env.ADMIN_EMAIL = " Owner@Plinkmind.tech ";
    process.env.ADMIN_PASSWORD = "owner password 1";
    await ensureOwnerAccount();
    await ensureOwnerAccount();
    await Promise.all([ensureOwnerAccount(), ensureOwnerAccount()]);

    const db = await getMainDb();
    const all = await db.select().from(users);
    expect(all).toHaveLength(1);
    expect(all[0].email).toBe("owner@plinkmind.tech");
    expect(all[0].isAdmin).toBe(true);
    const [ws] = await db.select().from(workspaces);
    expect(ws.id).toBe("owner");
    expect(ws.isOwner).toBe(true);
    expect(ws.ownerUserId).toBe(all[0].id);

    const { user, workspace } = await logIn("owner@plinkmind.tech", "owner password 1");
    expect(workspace.id).toBe("owner");
    expect(await workspaceForSession(user.id, workspace.id, user.tokenVersion)).toEqual(OWNER);

    // A changed ADMIN_PASSWORD later does not make a second owner.
    process.env.ADMIN_EMAIL = "someone-else@plinkmind.tech";
    await ensureOwnerAccount();
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("does nothing without ADMIN_EMAIL or ADMIN_PASSWORD", async () => {
    delete process.env.ADMIN_EMAIL;
    process.env.ADMIN_PASSWORD = "owner password 1";
    await ensureOwnerAccount();
    process.env.ADMIN_EMAIL = "owner@plinkmind.tech";
    delete process.env.ADMIN_PASSWORD;
    await ensureOwnerAccount();
    const db = await getMainDb();
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it("refuses a disabled workspace", async () => {
    await setSignupOpen(true);
    const { user, workspace } = await signUp(person);
    const db = await getMainDb();
    await db.update(workspaces).set({ status: "disabled" }).where(eq(workspaces.id, workspace.id));

    const refused = await apiError(logIn(person.email, person.password));
    expect(refused.status).toBe(403);
    expect(refused.code).toBe("WORKSPACE_DISABLED");
    expect(await workspaceForSession(user.id, workspace.id, user.tokenVersion)).toBeNull();
    // A wrong password still says only that the login is wrong.
    expect((await apiError(logIn(person.email, "wrong password!"))).code).toBe("BAD_LOGIN");
  });
});
