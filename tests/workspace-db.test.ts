// Each workspace has its own database, chosen from the workspace the code runs in.
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb, openWorkspaceIds, workspaceDbName } from "@/db";
import { getSetting, setSetting } from "@/lib/settings";
import { NoWorkspaceError, OWNER, currentWorkspace, runInWorkspace, tryCurrentWorkspace, workspaceDir, type Workspace } from "@/workspace/context";

const ws = (): Workspace => ({ id: randomUUID(), owner: false });
const saved = { ...process.env };

afterEach(() => {
  for (const key of ["DATABASE_URL", "MAX_OPEN_WORKSPACES", "PM_WORKSPACE_IDLE_MS", "PM_DEFAULT_WORKSPACE"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

afterAll(async () => {
  await closeDb();
  rmSync(path.resolve(process.env.WORKSPACES_DIR!), { recursive: true, force: true });
});

describe("workspace context", () => {
  it("knows which workspace it runs in", async () => {
    const a = ws();
    expect(tryCurrentWorkspace()).toBeNull();
    await runInWorkspace(a, async () => {
      expect(currentWorkspace()).toEqual(a);
      await Promise.resolve();
      expect(tryCurrentWorkspace()).toEqual(a);
    });
    expect(currentWorkspace()).toEqual(OWNER); // the test fallback
  });

  it("keeps workspace folders apart, and refuses odd ids", () => {
    const a = ws();
    expect(workspaceDir(OWNER)).toBe(path.resolve("data"));
    expect(workspaceDir(a)).toBe(path.resolve(process.env.WORKSPACES_DIR!, a.id));
    expect(() => workspaceDir({ id: "../owner", owner: false })).toThrow();
  });

  it("names a Postgres database after the workspace", () => {
    expect(workspaceDbName("0F8FAD5B-D9CB-469F-A165-70867728950E")).toBe("ws_0f8fad5bd9cb469fa16570867728950e");
    expect(() => workspaceDbName("owner")).toThrow();
    expect(() => workspaceDbName("x; DROP DATABASE y")).toThrow();
  });
});

describe("one database per workspace", () => {
  // Each test starts with no database open, so the limit counts only its own.
  beforeEach(() => closeDb());

  it("keeps two workspaces' settings apart", async () => {
    const a = ws();
    const b = ws();
    await runInWorkspace(a, () => setSetting("x", 1));
    expect(await runInWorkspace(b, () => getSetting("x", "fallback"))).toBe("fallback");
    expect(await runInWorkspace(a, () => getSetting("x", "fallback"))).toBe(1);
    expect(await runInWorkspace(OWNER, () => getSetting("x", "fallback"))).toBe("fallback");
  });

  it("throws without a workspace", async () => {
    delete process.env.PM_DEFAULT_WORKSPACE;
    await expect(getDb()).rejects.toBeInstanceOf(NoWorkspaceError);
    expect(() => currentWorkspace()).toThrow(NoWorkspaceError);
  });

  it("closes the least recently used database beyond the limit and reopens it", async () => {
    // Saved to folders, so a closed database still has its data when it opens again.
    process.env.DATABASE_URL = "";
    process.env.MAX_OPEN_WORKSPACES = "2";
    process.env.PM_WORKSPACE_IDLE_MS = "0";
    const [a, b, c] = [ws(), ws(), ws()];
    await runInWorkspace(a, () => setSetting("x", 1));
    await runInWorkspace(b, () => getSetting("x", 0));
    await runInWorkspace(c, () => getSetting("x", 0));
    expect(openWorkspaceIds()).not.toContain(a.id);
    expect(openWorkspaceIds()).toEqual(expect.arrayContaining([b.id, c.id]));
    expect(await runInWorkspace(a, () => getSetting("x", 0))).toBe(1);
    expect(openWorkspaceIds()).toContain(a.id);
    expect(openWorkspaceIds()).not.toContain(b.id);
  }, 180_000); // Four databases opened from folders: slow when the whole suite runs at once.

  it("never closes a database while a query runs on it", async () => {
    process.env.MAX_OPEN_WORKSPACES = "1";
    process.env.PM_WORKSPACE_IDLE_MS = "0";
    const [a, b, c] = [ws(), ws(), ws()];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const ready = new Promise<void>((resolve) => (started = resolve));
    const long = runInWorkspace(a, async () => {
      await setSetting("x", 1);
      started();
      await gate;
      return getSetting("x", 0);
    });
    await ready;
    await runInWorkspace(b, () => getSetting("x", 0));
    await runInWorkspace(c, () => getSetting("x", 0));
    expect(openWorkspaceIds()).toContain(a.id);
    release();
    expect(await long).toBe(1);
  });

  it("never closes the owner's database to make room", async () => {
    process.env.MAX_OPEN_WORKSPACES = "1";
    process.env.PM_WORKSPACE_IDLE_MS = "0";
    await runInWorkspace(OWNER, () => setSetting("ownerKey", "kept"));
    await runInWorkspace(ws(), () => getSetting("x", 0));
    await runInWorkspace(ws(), () => getSetting("x", 0));
    expect(openWorkspaceIds()).toContain(OWNER.id);
    expect(await runInWorkspace(OWNER, () => getSetting("ownerKey", ""))).toBe("kept");
  });
});

describe("deployment files", () => {
  it("names a workspace database safely", () => {
    expect(workspaceDbName(randomUUID())).toMatch(/^ws_[0-9a-f]{32}$/);
    for (const bad of ["", "ws_abc", "owner", "main", "0f8fad5b-d9cb-469f-a165-70867728950e; drop", "../x"]) {
      expect(() => workspaceDbName(bad)).toThrow();
    }
  });

  it("lists in .env.example the server settings the code reads, and compose provides the database", () => {
    const example = readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
    for (const key of ["ADMIN_EMAIL", "ADMIN_PASSWORD", "AUTH_SECRET", "DATABASE_URL", "MAX_OPEN_WORKSPACES", "POSTGRES_PASSWORD"]) {
      expect(example).toMatch(new RegExp(`^${key}=`, "m"));
    }
    expect(example).not.toMatch(/postgres:\/\/[^:\s]+:[^@\s]+@/);
    const compose = readFileSync(path.join(process.cwd(), "docker-compose.yml"), "utf8");
    expect(compose).toContain("postgres:17-alpine");
    expect(compose).toContain("service_healthy");
    expect(compose).toMatch(/@postgres:5432\/plinkmind/);
  });
});
