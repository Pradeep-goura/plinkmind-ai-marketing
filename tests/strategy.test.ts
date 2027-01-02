// The owner's own marketing strategy: optional, kept per company, and read by every agent that plans or writes.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/db";
import { buildSystemPrompt } from "@/ai/runner";
import { GET, PUT } from "@/app/api/strategy/route";
import { POST as readFile } from "@/app/api/strategy/file/route";
import { companyContext } from "@/cmo/agents";
import { getStrategy, saveStrategy, strategyCompany, strategyText, workspaceStrategyText } from "@/cmo/strategy";
import { runInWorkspace } from "@/workspace/context";
import { ownerRequest, signInOwner } from "./helpers/session";

const noParams = { params: Promise.resolve({}) } as never;
const URL_ = "http://localhost/api/strategy";
const put = (body: object) => PUT(ownerRequest(URL_, { method: "PUT", body: JSON.stringify(body) }), noParams);
const add = async (name: string, url: string) => (await (await getDb()).insert(schema.adProjects).values({ name, url }).returning())[0];
const upload = (name: string, content: string) => {
  const form = new FormData();
  form.set("file", new File([content], name));
  return readFile(ownerRequest(`${URL_}/file`, { method: "POST", body: form }), noParams);
};

beforeAll(async () => {
  await signInOwner();
});
afterAll(async () => {
  await closeDb();
});

describe("the owner's own strategy", () => {
  it("adds nothing until one is given", async () => {
    expect(await workspaceStrategyText()).toBe("");
    expect(await companyContext(null)).not.toContain("owner_strategy");
  });

  it("reaches the CMO's team and the specialists, for its own company only", async () => {
    const bakery = await add("Bakery", "https://bakery.example");
    expect((await put({ text: "  Sell only to factory safety managers.  " })).status).toBe(200);
    expect((await put({ company: bakery.id, text: "Fresh bread before 8 am." })).status).toBe(200);

    expect(await companyContext(null)).toContain("Sell only to factory safety managers.");
    const theirs = await companyContext(bakery.id);
    expect(theirs).toContain("Fresh bread before 8 am.");
    expect(theirs).not.toContain("factory safety managers");

    const [agent] = await (await getDb()).select().from(schema.agents).where(eq(schema.agents.id, "seo-content"));
    expect((await buildSystemPrompt(agent, "chat", "Write a post", [], false)).system).toContain("factory safety managers");
    expect(await (await GET(ownerRequest(`${URL_}?company=${bakery.id}`), noParams)).json()).toMatchObject({ text: "Fresh bread before 8 am.", company: "Bakery" });

    await put({ text: "" });
    expect(await workspaceStrategyText()).toBe("");
  });

  it("refuses an unknown company and a text that is too long", async () => {
    expect((await put({ company: randomUUID(), text: "x" })).status).toBe(404);
    const long = await put({ text: "x".repeat(12001) });
    expect(long.status).toBe(400);
    expect((await long.json()).fields.text).toMatch(/12,000/);
  });

  it("always sends the start, and marks only the rest as optional", async () => {
    await saveStrategy(null, `${"a".repeat(1500)}THE REST`);
    const text = await strategyText(null);
    expect(text.replace(/<background>[\s\S]*<\/background>/, "")).toContain("a".repeat(1500));
    expect(text).toMatch(/<background>[\s\S]*THE REST[\s\S]*<\/background>/);
    await saveStrategy(null, "");
  });

  it("works in a new user's workspace once a company is added", async () => {
    await runInWorkspace({ id: randomUUID(), owner: false, name: "Gia Bakes" }, async () => {
      await expect(saveStrategy(await strategyCompany(), "x")).rejects.toThrow(/website first/);
      await add("Gia Bakes", "https://gia.example");
      await saveStrategy(await strategyCompany(), "Weddings first.");
      expect(await getStrategy(await strategyCompany())).toBe("Weddings first.");
      expect(await workspaceStrategyText()).toContain("Weddings first.");
    });
  });

  it("reads a document into the form without saving it", async () => {
    expect(await (await upload("plan.txt", " Our plan ")).json()).toEqual({ text: "Our plan", cut: false });
    expect(await (await upload("plan.md", "y".repeat(12500))).json()).toMatchObject({ cut: true });
    expect(await getStrategy(null)).toBe("");
    expect((await upload("plan.csv", "a,b")).status).toBe(400);
    expect((await upload("plan.pdf", "not a pdf")).status).toBe(400);
  });
});
