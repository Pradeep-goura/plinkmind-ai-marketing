// Two-step login, undo, error tracking, switches, health checks and the staging copy.
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { generate } from "otplib";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { closeMainDb, getMainDb } from "@/db/main";
import { users } from "@/db/main-schema";
import { ensureOwnerAccount, logIn, setSignupOpen, signUp, workspaceForSession } from "@/accounts/accounts";
import { confirmTwoFactor, startTwoFactor, stopTwoFactor, twoFactorState } from "@/accounts/two-factor";
import { goLive } from "@/ads/launch";
import { inboundByNumber, isFresh } from "@/cmo/whatsapp";
import { stepMission } from "@/cmo/engine";
import { appEnv } from "@/lib/app-env";
import { ApiError, errorResponse } from "@/lib/api";
import { captureError, recentErrors, scrub, sentryTarget } from "@/lib/errors";
import { FLAGS, forgetFlags, isOn, listFlags, requireFlag, setFlag } from "@/lib/flags";
import { emptyOldTrash, listTrash, moveToTrash, restore } from "@/services/trash";
import { GET as live } from "@/app/api/health/route";
import { GET as ready } from "@/app/api/health/ready/route";
import { POST as login } from "@/app/api/auth/login/route";
import { DELETE as deleteBrand } from "@/app/api/ads/[id]/route";
import { POST as undo } from "@/app/api/trash/[id]/route";
import { ownerRequest, requestWithSession, signInOwner } from "./helpers/session";
import { stagingEnv, stagingProblem } from "../scripts/staging.mjs";

const saved = { ...process.env };
const code = async (p: Promise<unknown>) => p.then(() => null, (e) => (e as ApiError).code);
const at = (secret: string, seconds = 0) => generate({ secret, epoch: Math.floor(Date.now() / 1000) + seconds });

beforeAll(async () => {
  await signInOwner();
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  forgetFlags();
});
afterAll(async () => {
  await closeMainDb();
});

describe("two-step login", () => {
  const password = "a-long-password";
  async function person() {
    await setSignupOpen(true);
    const email = `${randomUUID()}@example.test`;
    const { user, workspace } = await signUp({ name: "Asha", email, password });
    return { email, user, workspace };
  }
  async function withTwoFactor() {
    const p = await person();
    const { secret } = await startTwoFactor(p.user.id, password);
    const { recoveryCodes } = await confirmTwoFactor(p.user.id, await at(secret));
    return { ...p, secret, recoveryCodes };
  }

  it("changes nothing until a code from the app proves the scan worked", async () => {
    const { email, user } = await person();
    expect(await code(startTwoFactor(user.id, "wrong-password"))).toBe("BAD_PASSWORD");
    await startTwoFactor(user.id, password);
    expect((await twoFactorState(user.id)).on).toBe(false);
    await logIn(email, password);
    expect(await code(confirmTwoFactor(user.id, "12345"))).toBe("BAD_CODE");
    await logIn(email, password);
  });

  it("asks for a code after the right password only, and takes each code once", async () => {
    const { email, user, workspace, secret } = await withTwoFactor();
    expect(await workspaceForSession(user.id, workspace.id, user.tokenVersion)).toBeNull(); // Other devices are signed out.
    expect(await code(logIn(email, "wrong-password"))).toBe("BAD_LOGIN");
    expect(await code(logIn(email, password))).toBe("TWO_FACTOR_REQUIRED");
    expect(await code(logIn(email, password, await at(secret)))).toBe("BAD_CODE"); // Used when it was turned on.
    const next = await at(secret, 30);
    const both = await Promise.allSettled([logIn(email, password, next), logIn(email, password, next)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const again = await logIn(email, password, "nope").catch((e) => e);
    expect(JSON.stringify(again)).not.toContain(secret);
  });

  it("takes each recovery code once, and stops guessing", async () => {
    const { email, user, recoveryCodes } = await withTwoFactor();
    expect(new Set(recoveryCodes).size).toBe(10);
    const { user: seen } = await logIn(email, password, recoveryCodes[0].toLowerCase());
    expect(Object.keys(seen)).not.toEqual(expect.arrayContaining(["totpSecret"]));
    expect(JSON.stringify(seen)).not.toMatch(/recovery|totpSecret|passwordHash/);
    expect(await code(logIn(email, password, recoveryCodes[0]))).toBe("BAD_CODE");
    expect((await twoFactorState(user.id)).recoveryCodesLeft).toBe(9);
    for (let i = 0; i < 5; i++) expect(await code(logIn(email, password, "000000"))).toBe("BAD_CODE");
    expect(await code(logIn(email, password, recoveryCodes[1]))).toBe("RATE_LIMITED");
  });

  it("keeps the secret encrypted and the recovery codes hashed", async () => {
    const { user, secret, recoveryCodes } = await withTwoFactor();
    const [row] = await (await getMainDb()).select().from(users).where(eq(users.id, user.id));
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(JSON.stringify(row)).not.toContain(recoveryCodes[0]);
  });

  it("needs the password and a code to turn off", async () => {
    const { email, user, recoveryCodes } = await withTwoFactor();
    expect(await code(stopTwoFactor(user.id, "wrong-password", recoveryCodes[0]))).toBe("BAD_PASSWORD");
    expect(await code(stopTwoFactor(user.id, password, ""))).toBe("BAD_CODE");
    await stopTwoFactor(user.id, password, recoveryCodes[0]);
    await logIn(email, password);
  });

  it("gives no cookie before the code, and says which field is wrong", async () => {
    const { email } = await withTwoFactor();
    const res = await login(requestWithSession("http://localhost/api/auth/login", null, { method: "POST", body: JSON.stringify({ email, password }) }), { params: Promise.resolve({}) });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((await res.json()).code).toBe("TWO_FACTOR_REQUIRED");
    const empty = await login(requestWithSession("http://localhost/api/auth/login", null, { method: "POST", body: JSON.stringify({ email, password: "" }) }), { params: Promise.resolve({}) });
    expect((await empty.json()).fields).toEqual({ password: "Enter your password." });
  });

  it("lets the owner in again through the server's own settings", async () => {
    const [owner] = await (await getMainDb()).select().from(users).where(eq(users.isAdmin, true));
    const { secret } = await startTwoFactor(owner.id, "owner-test-password");
    await confirmTwoFactor(owner.id, await at(secret));
    await ensureOwnerAccount();
    expect((await twoFactorState(owner.id)).on).toBe(true);
    process.env.ADMIN_RESET_2FA = "yes";
    await ensureOwnerAccount();
    expect((await twoFactorState(owner.id)).on).toBe(false);
    await signInOwner();
  });
});

describe("undo", () => {
  async function brand() {
    const db = await getDb();
    const [p] = await db.insert(schema.adProjects).values({ name: "Acme", url: "https://acme.test", learnings: [], competitorNames: ["Rival"] }).returning();
    const [m] = await db.insert(schema.cmoMissions).values({ goal: "Grow", adProjectId: p.id, status: "done" }).returning();
    const [ad] = await db.insert(schema.ads).values({ projectId: p.id, missionId: m.id, format: "static", template: "bold", persona: "x", angle: "y", hook: "Hello", headline: "H", primaryText: "T", cta: "LEARN_MORE" } as never).returning();
    const [o] = await db.insert(schema.opportunities).values({ adProjectId: p.id, title: "O", kind: "product" as never, impact: 1, confidence: 1, ease: 1, daysToRevenue: 1, score: 1.5 }).returning();
    const [w] = await db.insert(schema.weeklyCampaigns).values({ adProjectId: p.id, missionId: m.id, opportunityId: o.id, weekStart: `2026-${p.id.slice(0, 5)}`, weekId: "w" }).returning();
    return { p, m, ad, o, w };
  }
  const all = async (p: string) => {
    const db = await getDb();
    return JSON.stringify([
      await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, p)),
      await db.select().from(schema.ads).where(eq(schema.ads.projectId, p)),
      await db.select().from(schema.opportunities).where(eq(schema.opportunities.adProjectId, p)),
      await db.select().from(schema.weeklyCampaigns).where(eq(schema.weeklyCampaigns.adProjectId, p)),
      await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.adProjectId, p)),
    ]);
  };

  it("puts a brand back exactly as it was, with its ads, weeks and goals", async () => {
    const { p, m } = await brand();
    const before = await all(p.id);
    const res = await deleteBrand(ownerRequest(`http://localhost/api/ads/${p.id}`, { method: "DELETE" }), { params: Promise.resolve({ id: p.id }) });
    const { undo: id } = await res.json();
    expect(await all(p.id)).toBe("[[],[],[],[],[]]");
    const [kept] = await (await getDb()).select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, m.id));
    expect(kept.adProjectId).toBeNull();
    expect((await listTrash()).find((t) => t.id === id)).toMatchObject({ kind: "Brand", label: "Acme" });
    const back = await undo(ownerRequest(`http://localhost/api/trash/${id}`, { method: "POST" }), { params: Promise.resolve({ id }) });
    expect(back.status).toBe(200);
    expect(await all(p.id)).toBe(before);
    expect(await code(restore(id))).toBe("NOT_FOUND");
  });

  it("says so when what it belonged to is gone too, and keeps it", async () => {
    const { p, ad } = await brand();
    const adTrash = await moveToTrash({ table: "ads", id: ad.id, kind: "Ad", label: "Hello" });
    const brandTrash = await moveToTrash({ table: "ad_projects", id: p.id, kind: "Brand", label: "Acme" });
    expect(await code(restore(adTrash))).toBe("PARENT_GONE");
    await restore(brandTrash);
    await restore(adTrash);
    const [again] = await (await getDb()).select().from(schema.ads).where(eq(schema.ads.id, ad.id));
    expect(again.hook).toBe("Hello");
  });

  it("removes things for good after 30 days only", async () => {
    const { p } = await brand();
    const id = await moveToTrash({ table: "ad_projects", id: p.id, kind: "Brand", label: "Old" });
    await emptyOldTrash();
    expect((await listTrash()).some((t) => t.id === id)).toBe(true);
    await (await getDb()).execute(sql`update trash set created_at = now() - interval '31 days' where id = ${id}`);
    await emptyOldTrash();
    expect((await listTrash()).some((t) => t.id === id)).toBe(false);
  });
});

describe("error tracking", () => {
  it("removes keys, passwords, emails and phone numbers", () => {
    process.env.LLM_API_KEY = "very-private-value";
    const out = scrub(`very-private-value failed for asha@example.com +91 98765 43210 at https://x.test/a?access_token=abc123&b=1 Bearer abcdefghijk postgres://me:pw123@db/x {"password":"hunter22"} sk-${"x".repeat(24)}`);
    for (const secret of ["very-private-value", "asha@", "98765", "abc123", "abcdefghijk", "pw123", "hunter22", "xxxx"]) expect(out).not.toContain(secret);
    expect(out).toContain("b=1");
    expect(scrub("Task 12 failed after 3 tries (500)")).toBe("Task 12 failed after 3 tries (500)");
  });

  it("keeps errors on the server and sends them to Sentry when an address is set", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pm-logs-"));
    let sent = "";
    const server = createServer((req, res) => {
      req.on("data", (d) => (sent += d));
      req.on("end", () => res.end("{}"));
    });
    await new Promise<void>((r) => server.listen(0, r));
    const { port } = server.address() as { port: number };
    Object.assign(process.env, { LOG_DIR: dir, SENTRY_DSN: `http://public@127.0.0.1:${port}/42`, APP_ENV: "staging", APP_RELEASE: "abc" });
    captureError(new Error("Broke for asha@example.com", { cause: new Error("inner") }), "test");
    const [e] = await recentErrors();
    expect(e).toMatchObject({ where: "test", message: "Broke for [email] (inner)", env: "staging", release: "abc" });
    await expect.poll(() => sent).toContain('"environment":"staging"');
    expect(sent + readFileSync(path.join(dir, "errors.jsonl"), "utf8")).not.toContain("asha@");
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads a Sentry address, and ignores anything else", () => {
    expect(sentryTarget("https://abc@o1.ingest.sentry.io/99")?.url).toBe("https://o1.ingest.sentry.io/api/99/envelope/");
    for (const bad of [undefined, "", "nonsense", "https://o1.ingest.sentry.io/99"]) expect(sentryTarget(bad)).toBeNull();
  });
});

describe("switches", () => {
  it("are on by default, change at once, and the server's own setting wins", async () => {
    expect((await listFlags()).every((f) => f.on)).toBe(true);
    await setFlag("adLaunch", false);
    expect(await isOn("adLaunch")).toBe(false);
    expect(await isOn("publishing")).toBe(true);
    process.env.FLAG_AD_LAUNCH = "on";
    expect(await isOn("adLaunch")).toBe(true);
    delete process.env.FLAG_AD_LAUNCH;
    await setFlag("adLaunch", true);
  });

  it("stop ads and background work before anything happens", async () => {
    process.env.FLAG_AD_LAUNCH = "off";
    process.env.FLAG_AUTOPILOT = "off";
    expect(await code(goLive(randomUUID(), 100))).toBe("TURNED_OFF");
    expect(await stepMission(randomUUID())).toBe(false);
  });

  it("keep a staging copy from posting or advertising", async () => {
    process.env.APP_ENV = "staging";
    expect(await isOn("publishing")).toBe(false);
    expect(await code(requireFlag("publishing"))).toBe("TURNED_OFF");
    expect(await isOn("autopilot")).toBe(FLAGS.autopilot.staging);
  });
});

describe("form errors", () => {
  it("say in plain words what to enter", async () => {
    const schema = z.object({ n: z.coerce.number().int().min(1).max(30), t: z.string().min(1).max(5), own: z.string().min(3, "Enter a name.") });
    const say = async (v: unknown) => (await errorResponse(schema.safeParse(v).error).json()).fields;
    expect(await say({ n: 99, t: "", own: "" })).toEqual({ n: "Enter 30 or less.", t: "Fill this in.", own: "Enter a name." });
    expect(await say({ n: 0, t: "too long", own: "abc" })).toEqual({ n: "Enter 1 or more.", t: "Use at most 5 characters." });
    expect(await say({ n: "abc", t: "ok", own: "abc" })).toEqual({ n: "Enter a whole number." });
  });
});

describe("health", () => {
  it("answers without a login and tells nothing else", async () => {
    expect(await (await live()).json()).toEqual({ status: "ok" });
    const res = await ready();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ready", checks: { accounts: true, database: true, files: true, login: true } });
  });
});

describe("replayed WhatsApp calls", () => {
  const now = Date.parse("2026-12-26T00:00:00Z");
  const sec = (ms: number) => String(Math.floor((now + ms) / 1000));
  it("are refused by age", () => {
    expect(isFresh(sec(-60000), now)).toBe(true);
    expect(isFresh(sec(-6 * 86400000), now)).toBe(true);
    expect(isFresh(sec(-8 * 86400000), now)).toBe(false);
    expect(isFresh(sec(3600000), now)).toBe(false);
    expect(isFresh("nonsense", now)).toBe(false);
  });
  it("never reach the team", () => {
    const body = (timestamp: string) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "1" }, messages: [{ from: "91", id: "a", type: "text", timestamp, text: { body: "hi" } }] } }] }] });
    expect(inboundByNumber(body(String(Math.floor(Date.now() / 1000)))).get("1")).toHaveLength(1);
    expect(inboundByNumber(body("1600000000")).get("1")).toHaveLength(0);
  });
});

describe("staging copy", () => {
  const own = { ADMIN_EMAIL: "a@b.test", ADMIN_PASSWORD: "long-password", AUTH_SECRET: "staging-secret-staging" };
  it("never gets the real app's keys or data", () => {
    const env = stagingEnv({ ...own, PGLITE_DIR: "./data/pg" }, [{ LLM_API_KEY: "real", META_ACCESS_TOKEN: "real", DATABASE_URL: "postgres://real" }], { PATH: "x" });
    expect(JSON.stringify(env)).not.toContain("real");
    expect(env).toMatchObject({ PATH: "x", APP_ENV: "staging", LLM_API_KEY: "", PGLITE_DIR: "./data-staging/pg" });
  });
  it("refuses to start on the real database or secret", () => {
    expect(stagingProblem(own, [{}])).toBeNull();
    expect(stagingProblem({ ...own, DATABASE_URL: "postgres://x" }, [{ DATABASE_URL: "postgres://x" }])).toMatch(/real app's database/);
    expect(stagingProblem(own, [{ AUTH_SECRET: own.AUTH_SECRET }])).toMatch(/same as the real/);
    expect(stagingProblem({ ...own, ADMIN_PASSWORD: "change-me" }, [])).toMatch(/ADMIN_PASSWORD/);
  });
  it("counts an unknown name as production", () => {
    process.env.APP_ENV = "prodution";
    expect(appEnv()).toBe("production");
  });
});

describe("indexes", () => {
  it("cover every foreign key", async () => {
    const res = await (await getDb()).execute(sql`
      select c.conrelid::regclass::text || '.' || a.attname as col from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.connamespace = 'public'::regnamespace
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])`);
    expect((res as unknown as { rows: { col: string }[] }).rows.map((r) => r.col)).toEqual([]);
  });
});
