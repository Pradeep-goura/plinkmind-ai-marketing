// Background work, public links and webhooks run in the workspace they belong to, never the owner's by accident.
import { createHmac, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { closeDb, getDb, openWorkspaceIds, schema } from "@/db";
import { getMainDb } from "@/db/main";
import { workspaces } from "@/db/main-schema";
import { activeWorkspaces, setSignupOpen, signUp } from "@/accounts/accounts";
import { workspaceForWhatsApp } from "@/accounts/whatsapp-numbers";
import { startJob, waitForAdJob } from "@/ads/projects";
import { drive } from "@/cmo/engine";
import { mediaToken, readMediaToken } from "@/cmo/media-link";
import { runScheduledWork } from "@/cmo/scheduler";
import { finishLogin, loginProblem, saveCanvaApp, startLogin } from "@/canva/client";
import { createSessionToken } from "@/lib/crypto";
import { getSecret, getSetting, setSetting } from "@/lib/settings";
import { startFootage } from "@/media/auto-footage";
import { createFileResource } from "@/services/resources";
import { OWNER, currentWorkspace, runInWorkspace, workspaceBusyCount, type Workspace } from "@/workspace/context";
import { GET as mediaGet } from "@/app/api/public/media/[token]/route";
import { GET as canvaCallback } from "@/app/api/canva/callback/route";
import { POST as webhookPost } from "@/app/api/whatsapp/webhook/route";
import { PUT as settingsPut } from "@/app/api/settings/route";
import { requestWithSession } from "./helpers/session";
import { CANVA_ID, CANVA_SECRET, startStubCanva } from "./helpers/stub-canva.mjs";

const saved = { ...process.env };
const ENV_KEYS = ["MAX_OPEN_WORKSPACES", "PM_WORKSPACE_IDLE_MS", "WHATSAPP_APP_SECRET", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_OWNER_PHONE", "WHATSAPP_TOKEN", "WHATSAPP_GRAPH_URL", "CANVA_API_URL", "CANVA_AUTHORIZE_URL"];

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

afterAll(async () => {
  await closeDb();
  rmSync(path.resolve(process.env.WORKSPACES_DIR!), { recursive: true, force: true });
});

/** A signed-up user with a workspace in the main database, and a login for it. */
async function account(name = "Gia") {
  await setSignupOpen(true);
  const { user, workspace } = await signUp({ name, email: `${name.toLowerCase()}-${randomUUID()}@example.test`, password: "a long password" });
  const ws: Workspace = { id: workspace.id, owner: false, name: workspace.name };
  return { ws, token: createSessionToken({ userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion }) };
}

const params = <P,>(p: P) => ({ params: Promise.resolve(p) }) as never;

async function until<T>(fn: () => Promise<T | null | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("Timed out waiting.");
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("background jobs", () => {
  it("a job started in a workspace finishes in that workspace after the request ends", async () => {
    // One open workspace database at most, closed as soon as it is idle: only a held database stays open.
    process.env.MAX_OPEN_WORKSPACES = "1";
    process.env.PM_WORKSPACE_IDLE_MS = "0";
    const a: Workspace = { id: randomUUID(), owner: false };
    const projectId = randomUUID();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));

    // The "request": it starts the job and ends straight away.
    await runInWorkspace(a, async () => {
      await getDb();
      startJob(projectId, "scanning", async () => {
        await gate;
        await setSetting("background.result", { from: currentWorkspace().id });
      });
    });
    const done = waitForAdJob(projectId);
    expect(done).toBeDefined();

    // Other workspaces get busy. Without a hold the least recently used database (a's) would be closed now.
    await runInWorkspace({ id: randomUUID(), owner: false }, () => getDb());
    await runInWorkspace({ id: randomUUID(), owner: false }, () => getDb());
    expect(openWorkspaceIds()).toContain(a.id);
    expect(workspaceBusyCount(a.id)).toBeGreaterThan(0);

    release();
    await done;
    expect(workspaceBusyCount(a.id)).toBe(0);
    expect(await runInWorkspace(a, () => getSetting("background.result", null))).toEqual({ from: a.id });
    expect(await runInWorkspace(OWNER, () => getSetting("background.result", null))).toBeNull();
    // Opens three new databases (and the owner's) from cold, which is slow when other test files run alongside.
  }, 90000);

  it("every background launcher holds its workspace open while it runs", async () => {
    const a: Workspace = { id: randomUUID(), owner: false };
    await runInWorkspace(a, async () => {
      await getDb();
      const before = workspaceBusyCount(a.id);
      const missionRun = drive(randomUUID());
      expect(workspaceBusyCount(a.id)).toBe(before + 1);
      const footage = startFootage(randomUUID());
      expect(workspaceBusyCount(a.id)).toBe(before + 2);
      await Promise.all([missionRun.catch(() => {}), footage]);
      expect(workspaceBusyCount(a.id)).toBe(before);
    });
  });
});

/** One scheduler pass, waiting for the work it started. */
const settle = async (work: () => Promise<unknown>) => {
  await Promise.all(await runScheduledWork(work));
};

describe("scheduler", () => {
  it("the scheduler ticks each active workspace in its own database", async () => {
    const a = await account("Ana");
    const b = await account("Ben");
    const off = await account("Off");
    const old = await account("Old");
    const main = await getMainDb();
    await main.update(workspaces).set({ status: "disabled" }).where(eq(workspaces.id, off.ws.id));
    await main.update(workspaces).set({ lastActiveAt: new Date(Date.now() - 40 * 86400000) }).where(eq(workspaces.id, old.ws.id));

    const active = (await activeWorkspaces()).map((w) => w.id);
    expect(active[0]).toBe(OWNER.id);
    expect(active).toEqual(expect.arrayContaining([a.ws.id, b.ws.id]));
    expect(active).not.toContain(off.ws.id);
    expect(active).not.toContain(old.ws.id);

    const ticked: string[] = [];
    await settle(async () => {
      const id = currentWorkspace().id;
      ticked.push(id);
      // One workspace failing does not stop the others.
      if (id === a.ws.id) throw new Error("a broke");
      await setSetting("scheduler.ticked", id);
    });
    expect(ticked).toEqual(active);
    expect(await runInWorkspace(b.ws, () => getSetting("scheduler.ticked", null))).toBe(b.ws.id);
    expect(await runInWorkspace(OWNER, () => getSetting("scheduler.ticked", null))).toBe(OWNER.id);
    expect(await runInWorkspace(a.ws, () => getSetting("scheduler.ticked", null))).toBeNull();
    expect(await runInWorkspace(off.ws, () => getSetting("scheduler.ticked", null))).toBeNull();
  });

  it("a slow workspace does not hold up the others, and never runs twice at once", async () => {
    const a = await account("Slow");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const runs = new Map<string, number>();
    const work = async () => {
      const id = currentWorkspace().id;
      runs.set(id, (runs.get(id) ?? 0) + 1);
      // a's step takes as long as a reel waiting for its footage.
      if (id === a.ws.id) await gate;
    };

    const first = await runScheduledWork(work);
    // The pass returns while a's step is still running, and the owner's work ran in it too.
    await first[0]; // the owner's run: the owner comes first
    expect(runs.get(OWNER.id)).toBe(1);
    expect(runs.get(a.ws.id)).toBe(1);
    expect(workspaceBusyCount(a.ws.id)).toBeGreaterThan(0);

    // The next pass runs the others again but does not start a second run for a.
    await (await runScheduledWork(work))[0];
    expect(runs.get(OWNER.id)).toBe(2);
    expect(runs.get(a.ws.id)).toBe(1);

    release();
    await Promise.all(first);
    await settle(work);
    expect(runs.get(a.ws.id)).toBe(2);
  });
});

describe("public media links", () => {
  const picture = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");

  it("a public media link opens the file of its own workspace only", async () => {
    const a = await account("Media");
    const b = await account("Other");
    const { id, token } = await runInWorkspace(a.ws, async () => {
      const r = await createFileResource({ title: "Post", description: "", category: "campaign", trustLevel: "ai_draft", fileName: "post.png", data: picture, createdBy: "cmo" });
      return { id: r.id, token: mediaToken(r.id) };
    });
    expect(readMediaToken(token)).toMatchObject({ resourceId: id, format: "original", workspaceId: a.ws.id });

    const res = await mediaGet(new NextRequest(`http://localhost/api/public/media/${token}`), params({ token }));
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(picture)).toBe(true);

    // The same file id signed for another workspace finds nothing there.
    const elsewhere = await runInWorkspace(b.ws, async () => mediaToken(id));
    expect((await mediaGet(new NextRequest(`http://localhost/api/public/media/${elsewhere}`), params({ token: elsewhere }))).status).toBe(404);

    // A turned-off workspace's links stop working.
    const main = await getMainDb();
    await main.update(workspaces).set({ status: "disabled" }).where(eq(workspaces.id, a.ws.id));
    expect((await mediaGet(new NextRequest(`http://localhost/api/public/media/${token}`), params({ token }))).status).toBe(404);
  });

  it("an old link without a workspace opens the owner's file", async () => {
    const id = await runInWorkspace(OWNER, async () => (await createFileResource({ title: "Old post", description: "", category: "campaign", trustLevel: "ai_draft", fileName: "post.png", data: picture, createdBy: "cmo" })).id);
    const payload = Buffer.from(JSON.stringify({ r: id, f: "original", e: Date.now() + 60000 })).toString("base64url");
    const mac = createHmac("sha256", `${process.env.AUTH_SECRET}:public-media`).update(payload).digest("base64url");
    const old = `${payload}.${mac}`;
    expect(readMediaToken(old)).toMatchObject({ resourceId: id, workspaceId: OWNER.id });
    expect((await mediaGet(new NextRequest(`http://localhost/api/public/media/${old}`), params({ token: old }))).status).toBe(200);
    // A workspace id that is not one is refused.
    const odd = Buffer.from(JSON.stringify({ r: id, f: "original", e: Date.now() + 60000, w: "../owner" })).toString("base64url");
    const oddMac = createHmac("sha256", `${process.env.AUTH_SECRET}:public-media`).update(odd).digest("base64url");
    expect(readMediaToken(`${odd}.${oddMac}`)).toBeNull();
  });
});

describe("WhatsApp webhook", () => {
  const sign = (body: string, secret: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const message = (phoneNumberId: string, from: string, waId: string) =>
    JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneNumberId }, messages: [{ from, id: waId, type: "interactive", interactive: { button_reply: { id: "noop:1", title: "Hi" } } }] } }] }] });
  const post = (body: string, signature: string) => webhookPost(new NextRequest("http://localhost/api/whatsapp/webhook", { method: "POST", body, headers: { "x-hub-signature-256": signature } }));
  const seen = (ws: Workspace, waId: string) => runInWorkspace(ws, async () => (await (await getDb()).select().from(schema.waMessages).where(eq(schema.waMessages.waId, waId)))[0] ?? null);

  beforeAll(() => {
    process.env.WHATSAPP_GRAPH_URL = "http://127.0.0.1:9";
  });

  it("a message reaches the workspace that saved the number", async () => {
    process.env.WHATSAPP_GRAPH_URL = "http://127.0.0.1:9";
    const a = await account("Wanda");
    const number = String(Date.now()).slice(-10);
    const res = await settingsPut(
      requestWithSession("http://localhost/api/settings", a.token, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ whatsapp: { phoneNumberId: number, ownerPhone: "919800000001", templateName: "", templateLang: "en", token: "wa-token-a", appSecret: "app-secret-a", verifyToken: "verify-a" } }),
      }),
      params({}),
    );
    expect(res.status).toBe(200);
    expect((await workspaceForWhatsApp(number))?.id).toBe(a.ws.id);

    // Another workspace cannot take a number that is in use.
    const b = await account("Bo");
    const taken = await settingsPut(
      requestWithSession("http://localhost/api/settings", b.token, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ whatsapp: { phoneNumberId: number, ownerPhone: "919800000002", templateName: "", templateLang: "en" } }) }),
      params({}),
    );
    expect(taken.status).toBe(409);

    const waId = `wamid.${randomUUID()}`;
    const body = message(number, "919800000001", waId);
    expect((await post(body, sign(body, "wrong-secret"))).status).toBe(401);
    expect((await post(body, sign(body, "app-secret-a"))).status).toBe(200);
    await until(() => seen(a.ws, waId));
    expect(await seen(OWNER, waId)).toBeNull();
  });

  it("a WhatsApp message for an unknown number is ignored", async () => {
    process.env.WHATSAPP_GRAPH_URL = "http://127.0.0.1:9";
    process.env.WHATSAPP_APP_SECRET = "owner-app-secret";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "5550001111";
    process.env.WHATSAPP_OWNER_PHONE = "919800000009";
    process.env.WHATSAPP_TOKEN = "owner-wa-token";
    expect(await workspaceForWhatsApp("5550009999")).toBeNull();
    expect((await workspaceForWhatsApp("5550001111"))?.id).toBe(OWNER.id);

    const lost = `wamid.${randomUUID()}`;
    const body = message("5550009999", "919800000009", lost);
    // Even signed with the owner's secret, a number nobody saved does not reach the owner.
    expect((await post(body, sign(body, "owner-app-secret"))).status).toBe(200);
    // The owner's own number still reaches the owner.
    const mine = `wamid.${randomUUID()}`;
    const ownBody = message("5550001111", "919800000009", mine);
    expect((await post(ownBody, sign(ownBody, "owner-app-secret"))).status).toBe(200);
    await until(() => seen(OWNER, mine));
    expect(await seen(OWNER, lost)).toBeNull();
  });
});

describe("Canva sign-in", () => {
  it("a Canva sign-in returns to the workspace that started it", async () => {
    const canva = await startStubCanva();
    try {
      process.env.CANVA_API_URL = canva.url;
      process.env.CANVA_AUTHORIZE_URL = `${canva.url}/authorize`;
      const a = await account("Cara");
      const b = await account("Dev");
      const redirect = "http://127.0.0.1:3000/api/canva/callback";
      const begin = (ws: Workspace, back: string) =>
        runInWorkspace(ws, async () => {
          await saveCanvaApp(CANVA_ID, CANVA_SECRET);
          return startLogin(redirect, back);
        });
      const urlA = await begin(a.ws, "http://a.test");
      // b starts its own sign-in before a finishes: a's must not be lost.
      const urlB = await begin(b.ws, "http://b.test");

      const answer = async (url: string) => (await fetch(url, { redirect: "manual" })).headers.get("location")!;
      const fromA = await canvaCallback(new NextRequest(await answer(urlA)), params({}));
      expect(fromA.headers.get("location")).toBe("http://a.test/settings?tab=cmo&canva=connected");
      expect(await runInWorkspace(a.ws, () => getSecret("canva.tokens"))).toBeTruthy();
      expect(await runInWorkspace(b.ws, () => getSecret("canva.tokens"))).toBeNull();

      // b's sign-in is refused in Canva: the problem shows in b's Settings only.
      const state = new URL(urlB).searchParams.get("state")!;
      expect(await finishLogin(state, null)).toMatchObject({ ok: false, back: "http://b.test" });
      expect(await runInWorkspace(b.ws, async () => loginProblem())).toMatch(/did not allow/);
      expect(await runInWorkspace(a.ws, async () => loginProblem())).toBeNull();
      expect(await runInWorkspace(OWNER, async () => loginProblem())).toBeNull();
    } finally {
      await canva.close();
    }
  });
});

describe("AI provider rest", () => {
  it("a main provider that is down in one workspace is still tried in another", async () => {
    const { markMainDown, mainResting } = await import("@/ai/llm");
    const a: Workspace = { id: randomUUID(), owner: false };
    const b: Workspace = { id: randomUUID(), owner: false };
    await runInWorkspace(a, async () => markMainDown());
    expect(await runInWorkspace(a, async () => mainResting())).toBe(true);
    expect(await runInWorkspace(b, async () => mainResting())).toBe(false);
    expect(await runInWorkspace(OWNER, async () => mainResting())).toBe(false);
  });

  it("forgetting the rest in one workspace leaves the other workspaces' rest alone", async () => {
    const { markMainDown, mainResting, resetLlmFailover } = await import("@/ai/llm");
    const a: Workspace = { id: randomUUID(), owner: false };
    const b: Workspace = { id: randomUUID(), owner: false };
    await runInWorkspace(a, async () => markMainDown());
    await runInWorkspace(b, async () => markMainDown());
    await runInWorkspace(a, async () => resetLlmFailover());
    expect(await runInWorkspace(a, async () => mainResting())).toBe(false);
    expect(await runInWorkspace(b, async () => mainResting())).toBe(true);
  });
});

