// The setup checklist tells a new workspace what is left to set up. It reports only done or not, never a key.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { setSignupOpen, signUp } from "@/accounts/accounts";
import { createSessionToken } from "@/lib/crypto";
import { GET as getSetup } from "@/app/api/setup/route";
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
    expect(items.map((i) => i.id)).toEqual(["company", "ai", "images", "video", "stock", "voice", "publishing", "whatsapp"]);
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

  it("needs a login", async () => {
    const res = await getSetup(requestWithSession("http://localhost/api/setup", null), noParams);
    expect(res.status).toBe(401);
  });
});
