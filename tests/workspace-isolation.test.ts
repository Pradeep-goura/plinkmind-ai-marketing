// Keys, files and the Plinkmind brand belong to one workspace. A new workspace never borrows the owner's.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/db";
import { brandLook, defaultSite, isOwnBrand, lessonsKey } from "@/ads/brand";
import { bufferKey } from "@/buffer/client";
import { DEFAULT_AGENTS } from "@/ai/agent-definitions";
import { buildSystemPrompt, companyRules } from "@/ai/runner";
import { XR_CREATIVE_PLAYBOOK } from "@/ai/playbook";
import { brandProject } from "@/cmo/agents";
import { weekFolder } from "@/cmo/weekly/files";
import { getStorage } from "@/lib/storage";
import { getLlmConfig, getMetaConfig, getPexelsKey, getTavilyKey, getVideoConfig, getWhatsAppConfig, ownerEnv, saveSecret, setSetting } from "@/lib/settings";
import { voiceDir } from "@/media/voice";
import { OWNER, runInWorkspace, workspaceDir, type Workspace } from "@/workspace/context";
import { setSignupOpen, signUp } from "@/accounts/accounts";
import { createSessionToken } from "@/lib/crypto";
import { videoBrand } from "@/media/video";
import { renderCreative, CREATIVE_SIZES } from "@/media/template-creative";
import { neutralPrompt } from "@/db/seed";
import { GET as getImages, POST as postImages } from "@/app/api/images/route";
import { ownerRequest, requestWithSession, signInOwner } from "./helpers/session";

const newWorkspace = (name = "Gia Bakes"): Workspace => ({ id: randomUUID(), owner: false, name });
const saved = { ...process.env };
const ENV_KEYS = ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "VIDEO_PROVIDER", "VIDEO_API_KEY", "META_ACCESS_TOKEN", "WHATSAPP_TOKEN", "PEXELS_API_KEY", "TAVILY_API_KEY", "BUFFER_API_KEY", "CMO_WEBSITE"];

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

function setEnvKeys() {
  process.env.LLM_PROVIDER = "gemini";
  process.env.LLM_API_KEY = "env-llm-key";
  process.env.VIDEO_PROVIDER = "agnes";
  process.env.VIDEO_API_KEY = "env-video-key";
  process.env.META_ACCESS_TOKEN = "env-meta-token";
  process.env.WHATSAPP_TOKEN = "env-wa-token";
  process.env.PEXELS_API_KEY = "env-pexels";
  process.env.TAVILY_API_KEY = "env-tavily";
  process.env.BUFFER_API_KEY = "env-buffer";
  process.env.CMO_WEBSITE = "owner-site.example";
}

describe("keys", () => {
  it("a new workspace sees no AI key even when .env has one", async () => {
    setEnvKeys();
    const b = newWorkspace();
    await runInWorkspace(b, async () => {
      expect(ownerEnv("LLM_API_KEY")).toBeUndefined();
      const llm = await getLlmConfig();
      expect(llm.provider).toBeNull();
      expect(llm.apiKey).toBeNull();
      expect(llm.fromEnv).toBe(false);
      expect(llm.problem).toMatch(/No AI provider is set up/);
      expect((await getVideoConfig()).apiKey).toBeNull();
      expect((await getMetaConfig()).accessToken).toBeNull();
      expect((await getWhatsAppConfig()).token).toBeNull();
      expect(await getPexelsKey()).toBeNull();
      expect(await getTavilyKey()).toBeNull();
      expect(await bufferKey()).toBeNull();
      expect(defaultSite()).toBe("");
    });
  });

  it("a new workspace uses the keys it saved itself", async () => {
    setEnvKeys();
    const b = newWorkspace();
    await runInWorkspace(b, async () => {
      await setSetting("llm", { provider: "groq" });
      await saveSecret("llm.apiKey", "b-own-key");
      const llm = await getLlmConfig();
      expect(llm).toMatchObject({ provider: "groq", apiKey: "b-own-key", fromEnv: false, problem: null });
    });
  });

  it("the owner still uses .env keys", async () => {
    setEnvKeys();
    await runInWorkspace(OWNER, async () => {
      expect(ownerEnv("LLM_API_KEY")).toBe("env-llm-key");
      const llm = await getLlmConfig();
      expect(llm).toMatchObject({ provider: "gemini", apiKey: "env-llm-key", fromEnv: true, problem: null });
      expect((await getMetaConfig()).accessToken).toBe("env-meta-token");
      expect(await getPexelsKey()).toBe("env-pexels");
      expect(await bufferKey()).toBe("env-buffer");
      expect(defaultSite()).toBe("owner-site.example");
    });
  });
});

describe("files", () => {
  it("a file saved in one workspace cannot be read from another", async () => {
    const a = newWorkspace();
    const b = newWorkspace();
    const key = await runInWorkspace(a, () => getStorage().save(Buffer.from("only for a"), "txt"));
    expect(await runInWorkspace(a, async () => (await getStorage().read(key)).toString())).toBe("only for a");
    await expect(runInWorkspace(b, () => getStorage().read(key))).rejects.toThrow();
    await expect(runInWorkspace(OWNER, () => getStorage().read(key))).rejects.toThrow();
    await expect(runInWorkspace(a, async () => getStorage().localPath(key))).resolves.toBe(path.join(workspaceDir(a), "files", key));
  });

  it("the owner keeps its folders, and other workspaces get their own", async () => {
    const a = newWorkspace();
    await runInWorkspace(OWNER, async () => {
      expect(path.dirname(getStorage().localPath("x.txt"))).toBe(path.resolve(process.env.STORAGE_DIR!));
      expect(voiceDir()).toBe(path.resolve(process.env.VOICE_DIR || "./data/voice"));
      expect(weekFolder("2026-W51", "owner.example")).toBe(path.join(process.env.OUTPUT_DIR!, "campaigns", "2026-W51", "owner.example"));
    });
    await runInWorkspace(a, async () => {
      expect(voiceDir()).toBe(path.join(workspaceDir(a), "voice"));
      expect(weekFolder("2026-W51", "gia.example")).toBe(path.join(workspaceDir(a), "output", "campaigns", "2026-W51", "gia.example"));
    });
  });
});

describe("brand", () => {
  const project = (name: string, url = "https://example.com") => ({ id: randomUUID(), name, url, brand: null });

  it('only the owner gets the XR look, even for "Plinkmind Labs" or no company', async () => {
    await runInWorkspace(OWNER, async () => {
      expect(isOwnBrand(null)).toBe(true);
      expect(isOwnBrand(project("Plinkmind Labs"))).toBe(true);
      expect(isOwnBrand(project("Gia Bakes"))).toBe(false);
      expect(brandLook(null)).toEqual({ name: "Plinkmind", site: "plinkmind.tech", own: true });
      expect(companyRules()).toMatch(/Plinkmind/);
    });
    const b = newWorkspace("Plinkmind Labs");
    await runInWorkspace(b, async () => {
      expect(isOwnBrand(null)).toBe(false);
      expect(isOwnBrand(project("Plinkmind Labs", "https://plinkmind.tech"))).toBe(false);
      expect(brandLook(null)).toEqual({ name: "Plinkmind Labs", site: "", own: false });
      expect(brandLook(project("Plinkmind Labs")).own).toBe(false);
      expect(lessonsKey(null)).toBe("cmo.learnings");
      expect(companyRules()).not.toMatch(/plinkmind|XR/i);
      const db = await getDb();
      const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.isCommander, true));
      const { system } = await buildSystemPrompt(agent, "chat", "anything", [], false);
      expect(system).not.toMatch(/plinkmind/i);
      expect(system).not.toContain(XR_CREATIVE_PLAYBOOK);
    });
    const unnamed: Workspace = { id: randomUUID(), owner: false };
    await runInWorkspace(unnamed, async () => {
      expect(brandLook(null)).toEqual({ name: "Your company", site: "", own: false });
    });
  });

  it("a new workspace's own company is its brand when none is chosen", async () => {
    const b = newWorkspace();
    await runInWorkspace(b, async () => {
      const db = await getDb();
      expect(await brandProject(null)).toBeNull();
      const [row] = await db.insert(schema.adProjects).values({ name: "Gia Bakes", url: "https://gia.example", brand: { name: "Gia Bakes", oneLiner: "Bread", url: "https://gia.example" } as never }).returning();
      expect((await brandProject(null))?.id).toBe(row.id);
    });
  });
});

describe("seed", () => {
  it("a new workspace starts with agents but no Plinkmind company files", async () => {
    const b = newWorkspace();
    await runInWorkspace(b, async () => {
      const db = await getDb();
      const agents = await db.select().from(schema.agents);
      expect(agents.length).toBe(DEFAULT_AGENTS.length);
      for (const a of agents) expect(a.systemPrompt).not.toMatch(/plinkmind|\bXR\b/i);
      const files = await db.select().from(schema.resources);
      expect(files.filter((r) => /plinkmind/i.test(`${r.title} ${r.textContent ?? ""} ${r.sourceUrl ?? ""}`))).toEqual([]);
    });
    await runInWorkspace(OWNER, async () => {
      const db = await getDb();
      const titles = (await db.select({ title: schema.resources.title }).from(schema.resources)).map((r) => r.title);
      expect(titles).toContain("Plinkmind company profile");
      expect(titles).toContain("Plinkmind logo");
      // The owner's agents keep today's instructions exactly.
      const agents = await db.select({ id: schema.agents.id, systemPrompt: schema.agents.systemPrompt }).from(schema.agents);
      for (const a of DEFAULT_AGENTS) expect(agents.find((x) => x.id === a.id)?.systemPrompt).toBe(a.systemPrompt);
    });
    expect(neutralPrompt("Explain XR plainly. Plinkmind's team.")).toBe("Explain the product plainly. the company's team.");
  });
});

describe("logo in videos and template images", () => {
  it("a Video Studio plan with no company carries the Plinkmind logo only in the owner's workspace", async () => {
    await runInWorkspace(OWNER, async () => {
      expect(videoBrand({})).toEqual({ brandName: undefined, showLogo: true });
      expect(videoBrand({ brand: { name: "Acme", site: "acme.example", own: false } })).toEqual({ brandName: "Acme", showLogo: false });
    });
    await runInWorkspace(newWorkspace(), async () => {
      expect(videoBrand({})).toEqual({ brandName: "Gia Bakes", showLogo: false });
      expect(videoBrand({ brand: null })).toEqual({ brandName: "Gia Bakes", showLogo: false });
    });
  });

  it("template images in a new workspace never get the Plinkmind logo or website", async () => {
    await setSignupOpen(true);
    const { user, workspace } = await signUp({ name: "Gia", company: "Gia Bakes", email: `gia-${Date.now()}@example.test`, password: "a long password" });
    const token = createSessionToken({ userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion });
    const ws: Workspace = { id: workspace.id, owner: false };
    const noParams = { params: Promise.resolve({}) } as never;

    const got = await (await getImages(requestWithSession("http://localhost/api/images", token), noParams)).json();
    expect(got).toMatchObject({ own: false, defaults: { footer: "", showLogo: false } });

    const input = { action: "template", heading: "Fresh bread", body: "", footer: "gia.example", size: "square", showLogo: true };
    const res = await postImages(requestWithSession("http://localhost/api/images", token, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), noParams);
    expect(res.status).toBe(200);
    const made = await res.json();
    const png = await runInWorkspace(ws, () => getStorage().read(made.storageKey));
    const { width, height } = CREATIVE_SIZES.square;
    const plain = await renderCreative({ width, height, heading: "Fresh bread", body: "", footer: "gia.example", background: null, showLogo: false });
    const withLogo = await renderCreative({ width, height, heading: "Fresh bread", body: "", footer: "gia.example", background: null, showLogo: true });
    expect(withLogo.equals(plain)).toBe(false);
    expect(png.equals(plain)).toBe(true);

    await signInOwner();
    const ownerGot = await (await getImages(ownerRequest("http://localhost/api/images"), noParams)).json();
    expect(ownerGot).toMatchObject({ own: true, defaults: { footer: "plinkmind.tech", showLogo: true } });
  });
});
