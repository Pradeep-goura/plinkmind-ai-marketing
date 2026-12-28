// The setup checklist tells a new workspace what is left to set up. It reports only done or not, never a key.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb } from "@/db";
import { setSignupOpen, signUp } from "@/accounts/accounts";
import { createSessionToken } from "@/lib/crypto";
import { accountSummary, nameWorkspaceAfterCompany } from "@/accounts/accounts";
import { GET as getSetup, POST as postSetup } from "@/app/api/setup/route";
import { PUT as putSettings } from "@/app/api/settings/route";
import { ownerRequest, requestWithSession, signInOwner } from "./helpers/session";

const noParams = { params: Promise.resolve({}) } as never;
const saved = { ...process.env };
const ENV_KEYS = ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL", "PEXELS_API_KEY", "CMO_WEBSITE"];
const ENV_LLM_KEY = "env-llm-key-must-not-leak";

type Item = { id: string; label: string; done: boolean; required: boolean; href: string; fromServer?: boolean };

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

afterAll(async () => {
  await closeDb();
});

beforeAll(async () => {
  await signInOwner();
  await setSignupOpen(true);
});

async function newUserToken() {
  const { user, workspace } = await signUp({ name: "Gia", company: "Gia Bakes", email: `gia-${Date.now()}-${Math.random()}@example.test`, password: "a long password" });
  return createSessionToken({ userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion });
}

async function checklist(req: Parameters<typeof getSetup>[0]) {
  const res = await getSetup(req, noParams);
  expect(res.status).toBe(200);
  const text = await res.text();
  return { text, items: (JSON.parse(text) as { items: Item[] }).items };
}

const byId = (items: Item[], id: string) => items.find((i) => i.id === id)!;

describe("setup checklist", () => {
  it("a new workspace shows company and AI as not done", async () => {
    // The server has an AI key, but a new workspace never borrows it.
    process.env.LLM_PROVIDER = "gemini";
    process.env.LLM_API_KEY = ENV_LLM_KEY;
    const token = await newUserToken();
    const { text, items } = await checklist(requestWithSession("http://localhost/api/setup", token));
    expect(items.map((i) => i.id)).toEqual(["company", "ai", "images", "video", "stock", "voice", "strategy", "publishing", "whatsapp"]);
    expect(byId(items, "company")).toMatchObject({ done: false, required: true });
    expect(byId(items, "ai")).toMatchObject({ done: false, required: true });
    for (const item of items) {
      expect(item.done).toBe(false);
      expect(item.fromServer).toBe(false);
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.href).toMatch(/^\/(settings|cmo)/);
    }
    expect(items.filter((i) => i.required).map((i) => i.id)).toEqual(["company", "ai"]);
    expect(text).not.toContain(ENV_LLM_KEY);
  });

  it("saving an AI key marks it done", async () => {
    const token = await newUserToken();
    const key = "workspace-llm-key-must-not-leak";
    const body = { llm: { provider: "gemini", model: "gemini-2.5-flash", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", useTools: true, apiKey: key } };
    const put = await putSettings(requestWithSession("http://localhost/api/settings", token, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), noParams);
    expect(put.status).toBe(200);
    const { text, items } = await checklist(requestWithSession("http://localhost/api/setup", token));
    expect(byId(items, "ai")).toMatchObject({ done: true, fromServer: false });
    expect(byId(items, "company").done).toBe(false);
    expect(text).not.toContain(key);
  });

  it("the owner's keys from the server settings count as done, and are marked so", async () => {
    process.env.LLM_PROVIDER = "gemini";
    process.env.LLM_API_KEY = ENV_LLM_KEY;
    process.env.PEXELS_API_KEY = "env-pexels-must-not-leak";
    const { text, items } = await checklist(ownerRequest("http://localhost/api/setup"));
    expect(byId(items, "ai")).toMatchObject({ done: true, fromServer: true });
    expect(byId(items, "stock")).toMatchObject({ done: true, fromServer: true });
    // The owner's company is Plinkmind until another is added.
    expect(byId(items, "company").done).toBe(true);
    expect(text).not.toContain(ENV_LLM_KEY);
    expect(text).not.toContain("env-pexels-must-not-leak");
  });

  describe("the one-step setup", () => {
    const start = async (token: string, body: unknown) => {
      const res = await postSetup(requestWithSession("http://localhost/api/setup", token, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), noParams);
      return { status: res.status, json: (await res.json()) as { error?: string; code?: string; note?: string | null } };
    };
    /** Google's answer to the key check. Every other address is refused, so nothing leaves this computer. */
    const google = (status: number, body: unknown) =>
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
        if (String(url).includes("generativelanguage.googleapis.com")) return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
        throw new TypeError("no network in tests");
      });
    afterEach(() => vi.restoreAllMocks());

    it("checks the key, saves it, adds the company and needs nothing else", async () => {
      google(200, { model: "gemini", choices: [{ message: { content: "OK" }, finish_reason: "stop" }] });
      const token = await newUserToken();
      const res = await start(token, { provider: "gemini", apiKey: "a-good-key", website: "gia.invalid" });
      expect(res).toMatchObject({ status: 200, json: { ok: true, note: null } });
      const { items, text } = await checklist(requestWithSession("http://localhost/api/setup", token));
      expect(items.filter((i) => i.required).every((i) => i.done)).toBe(true);
      expect(text).not.toContain("a-good-key");
    });

    it("a wrong key saves nothing, and says so in plain words", async () => {
      google(400, { error: { message: "API key not valid." } });
      const token = await newUserToken();
      const res = await start(token, { provider: "gemini", apiKey: "wrong", website: "gia.invalid" });
      expect(res).toMatchObject({ status: 400, json: { code: "BAD_KEY" } });
      expect(res.json.error).toMatch(/Google Gemini did not accept this key/);
      const { items } = await checklist(requestWithSession("http://localhost/api/setup", token));
      expect(items.some((i) => i.done)).toBe(false);
    });

    it("says what is missing", async () => {
      const token = await newUserToken();
      expect((await start(token, { website: "gia.invalid" })).json.error).toBe("Paste your AI key.");
      expect((await start(token, { provider: "gemini", apiKey: "k" })).json.error).toBe("Enter your website address.");
    });

    it("a workspace named after the person takes the company's name, a chosen name stays", async () => {
      const make = async (company: string | null) => signUp({ name: "Gia", company, email: `gia-${Date.now()}-${Math.random()}@example.test`, password: "a long password" });
      const nameOf = async (a: Awaited<ReturnType<typeof make>>) => {
        await nameWorkspaceAfterCompany(a.workspace.id, "Gia Bakes");
        return (await accountSummary(a.user.id, a.workspace.id))?.workspace.name;
      };
      expect(await nameOf(await make(null))).toBe("Gia Bakes");
      expect(await nameOf(await make("Gia and Sons"))).toBe("Gia and Sons");
    });
  });

  it("needs a login", async () => {
    const res = await getSetup(requestWithSession("http://localhost/api/setup", null), noParams);
    expect(res.status).toBe(401);
  });
});
