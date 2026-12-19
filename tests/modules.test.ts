import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "@/db";
import { readResourceForAgent, retrieveContext, searchResources, createFileResource, createTextResource, updateResource, addFileVersion } from "@/services/resources";
import { applyContentAction, createContent, updateContentBody } from "@/services/content";
import { importMetricsCsv, getAnalytics, loadSampleData, metricsSummaryForAgent, parseMetricsCsv } from "@/services/analytics";
import { campaignToPptx, markdownToDocx, markdownToHtml } from "@/services/export";
import { renderCreative, wrapText } from "@/media/template-creative";
import { buildSrt, findFfmpeg, renderVideoFile, startRender, waitForRender } from "@/media/video";
import { startWorkflow, waitForWorkflow } from "@/orchestrator/engine";
import { generateAiImage } from "@/media/images";
import { getLlmConfig, getSecret, saveSecret, setSetting } from "@/lib/settings";
import { listIntegrations } from "@/services/integrations";
import { OWNER, runInWorkspace } from "@/workspace/context";
import { setupStub } from "./helpers/setup";

const run = promisify(execFile);
let stub: Awaited<ReturnType<typeof setupStub>>;
beforeAll(async () => {
  stub = await setupStub();
});
afterAll(async () => {
  await stub.close();
  await rm(process.env.STORAGE_DIR!, { recursive: true, force: true });
});

describe("shared resource library", () => {
  it("searches content and enforces agent permissions", async () => {
    const r = await createTextResource({ title: "Zebra launch notes", category: "market", trustLevel: "external_research", text: "The zebra-pattern WebAR demo tested well with furniture retailers." });
    const hits = await searchResources({ query: "furniture demo", categories: ["market"] });
    expect(hits.map((h) => h.id)).toContain(r.id);
    expect((await searchResources({ query: "furniture demo", categories: ["brand"] })).map((h) => h.id)).not.toContain(r.id);
    await expect(readResourceForAgent(r.id, ["brand"])).rejects.toThrow(/does not have access/);
    expect((await readResourceForAgent(r.id, ["market"])).text).toContain("zebra-pattern");
  });

  it("retrieves pinned company facts, labeled by trust", async () => {
    const ctx = await retrieveContext("anything", ["company", "brand"]);
    expect(ctx.text).toContain("[Verified company information] Plinkmind company profile");
    expect(ctx.text).toContain("[Approved brand asset]");
  });

  it("uses only the case studies plinkmind.tech publishes, and forbids invented results", async () => {
    const db = await getDb();
    const [row] = await db.select().from(schema.resources).where(eq(schema.resources.title, "Case studies on plinkmind.tech"));
    expect(row.sourceUrl).toBe("https://plinkmind.tech/work");
    expect(row.textContent).toMatch(/never add numbers/);
    // The award is not on the new website, so it still needs a person to confirm it.
    expect(row.textContent).toMatch(/Hackathon.*ask before using it/s);
  });

  it("uploads and extracts text, keeping version history", async () => {
    const r = await createFileResource({ title: "Notes", category: "market", trustLevel: "external_research", fileName: "notes.md", data: Buffer.from("# Quokka research") });
    expect(r).toMatchObject({ extractionStatus: "extracted", textContent: "# Quokka research", version: 1 });
    expect((await searchResources({ query: "quokka" })).map((h) => h.id)).toContain(r.id);
    const v2 = await addFileVersion(r.id, "notes.txt", Buffer.from("Wombat research"), "Update");
    expect(v2.version).toBe(2);
    expect((await searchResources({ query: "wombat" })).map((h) => h.id)).toContain(r.id);
    const v3 = await updateResource(r.id, { trustLevel: "verified_company" });
    expect(v3.version).toBe(3);
    const db = await getDb();
    const versions = await db.select().from(schema.resourceVersions).where(eq(schema.resourceVersions.resourceId, r.id));
    expect(versions.map((v) => v.version).sort()).toEqual([1, 2, 3]);
    expect(versions.find((v) => v.version === 1)!.textContent).toContain("Quokka");
  });

  it("reads a real DOCX and PDF", async () => {
    const docx = await markdownToDocx("Doc title", "Capybara document text");
    const a = await createFileResource({ title: "D", category: "market", trustLevel: "ai_draft", fileName: "d.docx", data: docx });
    expect(a.extractionStatus).toBe("extracted");
    expect(a.textContent).toContain("Capybara");

    const stream = "BT /F1 18 Tf 72 720 Td (Armadillo pdf text) Tj ET";
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const b = await createFileResource({ title: "P", category: "market", trustLevel: "ai_draft", fileName: "p.pdf", data: Buffer.from(pdf) });
    expect(b.extractionStatus).toBe("extracted");
    expect(b.textContent).toContain("Armadillo");
  });

  it("rejects unsafe uploads", async () => {
    const base = { title: "x", category: "market", trustLevel: "ai_draft" };
    await expect(createFileResource({ ...base, fileName: "a.exe", data: Buffer.from("x") })).rejects.toThrow(/not supported/);
    await expect(createFileResource({ ...base, fileName: "a.html", data: Buffer.from("<script>") })).rejects.toThrow(/not supported/);
    await expect(createFileResource({ ...base, fileName: "fake.png", data: Buffer.from("not an image") })).rejects.toThrow(/do not match/);
    await expect(createFileResource({ ...base, fileName: "empty.txt", data: Buffer.alloc(0) })).rejects.toThrow(/empty/);
  });
});

describe("content workflow", () => {
  const make = () => createContent({ title: "Post", contentType: "social_post", body: "Hello" });
  it("cannot be scheduled or marked published before approval", async () => {
    const c = await make();
    expect(c.publicationStatus).toBe("unpublished");
    await expect(applyContentAction(c.id, { action: "schedule", scheduledFor: "2030-01-01T10:00" })).rejects.toThrow(/Approve/);
    await expect(applyContentAction(c.id, { action: "record_published" })).rejects.toThrow(/Approve/);
    await expect(applyContentAction(c.id, { action: "send_webhook" })).rejects.toThrow(/Approve/);
  });
  it("moves through draft, review, approved, scheduled and published", async () => {
    const c = await make();
    expect((await applyContentAction(c.id, { action: "submit_review" }))).toMatchObject({ approvalStatus: "review" });
    expect((await applyContentAction(c.id, { action: "approve" }))).toMatchObject({ approvalStatus: "approved", publicationStatus: "unpublished" });
    expect((await applyContentAction(c.id, { action: "schedule", scheduledFor: "2030-01-01T10:00" }))).toMatchObject({ publicationStatus: "scheduled" });
    const done = await applyContentAction(c.id, { action: "record_published", url: "https://example.com/p" });
    expect(done).toMatchObject({ publicationStatus: "published", publishedVia: "manual", publishedUrl: "https://example.com/p" });
  });
  it("keeps versions, duplicates and archives", async () => {
    const c = await make();
    const edited = await updateContentBody(c, c.title, "Edited", "Edit");
    expect(edited.version).toBe(2);
    const copy = await applyContentAction(c.id, { action: "duplicate" });
    expect(copy).toMatchObject({ title: "Post (copy)", body: "Edited", approvalStatus: "draft" });
    expect(await applyContentAction(c.id, { action: "archive" })).toMatchObject({ archived: true });
  });
  it("webhook needs configuration and reports only a handoff", async () => {
    const c = await make();
    await applyContentAction(c.id, { action: "approve" });
    await expect(applyContentAction(c.id, { action: "send_webhook" })).rejects.toThrow(/No publishing webhook/);
    process.env.PUBLISH_WEBHOOK_URL = `${stub.url}/nope`;
    await expect(applyContentAction(c.id, { action: "send_webhook" })).rejects.toThrow(/returned an error/);
    process.env.PUBLISH_WEBHOOK_URL = "http://127.0.0.1:1/x";
    await expect(applyContentAction(c.id, { action: "send_webhook" })).rejects.toThrow(/Could not reach/);
    delete process.env.PUBLISH_WEBHOOK_URL;
  });
  it("studio generation saves one draft and regeneration adds a version", async () => {
    const wf = await startWorkflow({ objective: "Write a post", title: "Studio", source: "studio", meta: { contentSpec: { title: "Studio post", contentType: "social_post", platform: "LinkedIn" } }, tasks: [{ key: "g", agent_id: "social", title: "Create", instructions: "Create", depends_on: [], review: false }] });
    await waitForWorkflow(wf.id);
    const db = await getDb();
    const [item] = await db.select().from(schema.contentItems).where(eq(schema.contentItems.workflowId, wf.id));
    expect(item).toMatchObject({ title: "Studio post", platform: "LinkedIn", approvalStatus: "draft" });
    expect(item.body).toContain("MARKER-social");
    const [row] = await db.select().from(schema.workflows).where(eq(schema.workflows.id, wf.id));
    expect(row.status).toBe("COMPLETED");
    expect(row.meta.deliverablesSaved).toBe(true);

    const re = await startWorkflow({ objective: "Again", title: "Re", source: "regenerate", meta: { contentSpec: { contentType: "social_post", regenerateId: item.id } }, tasks: [{ key: "g", agent_id: "social", title: "Regenerate", instructions: "Again", depends_on: [], review: false }] });
    await waitForWorkflow(re.id);
    const [after] = await db.select().from(schema.contentItems).where(eq(schema.contentItems.id, item.id));
    expect(after.version).toBe(2);
    expect(after.body).not.toBe(item.body);
    const versions = await db.select().from(schema.contentVersions).where(eq(schema.contentVersions.contentId, item.id));
    expect(versions).toHaveLength(2);
  });
});

describe("exports", () => {
  it("escapes scripts in HTML exports", () => {
    const html = markdownToHtml("T<script>", "Hello\n\n<script>alert(1)</script>");
    expect(html).not.toContain("<script>");
  });
  it("creates valid DOCX and PPTX zip files", async () => {
    const docx = await markdownToDocx("T", "# H\n- a\n**b** c");
    expect(docx.subarray(0, 2).toString()).toBe("PK");
    const pptx = await campaignToPptx({ name: "C", objective: "", audience: "", market: "", channels: [], kpis: "", startDate: null, endDate: null, items: [] });
    expect(pptx.subarray(0, 2).toString()).toBe("PK");
    expect(pptx.length).toBeGreaterThan(5000);
  });
  it("names Plinkmind on the deck only in the owner's workspace", async () => {
    const { default: JSZip } = await import("jszip");
    const deck = { name: "C", objective: "", audience: "", market: "", channels: [], kpis: "", startDate: null, endDate: null, items: [] };
    const firstSlide = async (pptx: Buffer) => (await JSZip.loadAsync(pptx)).file("ppt/slides/slide1.xml")!.async("string");
    expect(await firstSlide(await runInWorkspace(OWNER, () => campaignToPptx(deck)))).toContain("Plinkmind campaign plan");
    const other = await firstSlide(await runInWorkspace({ id: randomUUID(), owner: false }, () => campaignToPptx(deck)));
    expect(other).toContain("Campaign plan");
    expect(other).not.toContain("Plinkmind");
  });
});

describe("images", () => {
  it("makes a real PNG at the right size", async () => {
    const png = await renderCreative({ width: 1080, height: 1350, heading: "See <it> & place it", body: "Long body ".repeat(30), footer: "plinkmind.tech" });
    const meta = await sharp(png).metadata();
    expect(meta).toMatchObject({ format: "png", width: 1080, height: 1350 });
  });
  it("places the logo on the image when asked", async () => {
    const base = { width: 1080, height: 1080, heading: "Heading" };
    const pixel = async (png: Buffer) => {
      const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
      let bright = 0;
      for (let y = 80; y < 180; y++) for (let x = 80; x < 180; x++) if (data[(y * info.width + x) * info.channels] > 200) bright++;
      return bright;
    };
    expect(await pixel(await renderCreative(base))).toBe(0);
    expect(await pixel(await renderCreative({ ...base, showLogo: true }))).toBeGreaterThan(200);
  });
  it("adds the official logo to the library as an approved asset", async () => {
    const db = await getDb();
    const [logo] = await db.select().from(schema.resources).where(eq(schema.resources.title, "Plinkmind logo"));
    expect(logo).toMatchObject({ category: "brand", trustLevel: "approved_brand", mimeType: "image/png" });
    expect(logo.storageKey).toBeTruthy();
  });
  it("wraps and truncates long text", () => {
    expect(wrapText("one two three four", 7, 2)).toEqual(["one two", "three…"]);
  });
  it("explains a missing image provider instead of faking an image", async () => {
    await expect(generateAiImage("a prompt", 1024, 1024)).rejects.toThrow(/No AI image provider/);
  });
});

describe("video", () => {
  it("builds subtitle timings", () => {
    expect(buildSrt([{ durationSec: 2, voiceover: "One", onScreenText: "" }, { durationSec: 3, voiceover: "Two", onScreenText: "" }])).toBe("1\n00:00:00,000 --> 00:00:02,000\nOne\n\n2\n00:00:02,000 --> 00:00:05,000\nTwo\n");
  });
  it("plan and render produce a real MP4 only after rendering", async () => {
    expect(await findFfmpeg()).toBeTruthy();
    const db = await getDb();
    const [project] = await db.insert(schema.videoProjects).values({ title: "Reel test", brief: "b", format: "square" }).returning();
    const wf = await startWorkflow({ objective: "Make a reel", title: "Reel", source: "video_studio", meta: { videoProjectId: project.id }, tasks: [{ key: "video", agent_id: "video", title: "Plan", instructions: "Plan", depends_on: [], review: false }] });
    await waitForWorkflow(wf.id);
    let [row] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, project.id));
    expect(row.status).toBe("planned");
    expect(row.outputResourceId).toBeNull();
    const [script] = await db.select().from(schema.contentItems).where(eq(schema.contentItems.id, row.contentId!));
    expect(script.body).toContain("plan only");

    await startRender(project.id);
    await waitForRender(project.id);
    [row] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, project.id));
    expect(row.error).toBeNull();
    expect(row.status).toBe("rendered");
    const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, row.outputResourceId!));
    expect(file.mimeType).toBe("video/mp4");
    const ffmpeg = (await findFfmpeg())!;
    const probe = await run(ffmpeg, ["-i", `${process.env.STORAGE_DIR}/${file.storageKey}`]).catch((e) => e.stderr as string);
    expect(String(probe)).toMatch(/Duration: 00:00:0[34]/);
    expect(String(probe)).toMatch(/1080x1080/);
    expect(String(probe)).toMatch(/Audio: aac/);
  }, 120000);
  it("records a render failure honestly", async () => {
    const db = await getDb();
    const [project] = await db.insert(schema.videoProjects).values({ title: "No plan", brief: "b" }).returning();
    await startRender(project.id);
    await waitForRender(project.id);
    const [row] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, project.id));
    expect(row.status).toBe("failed");
    expect(row.outputResourceId).toBeNull();
  });
  it("fails clearly if the agent returns no storyboard", async () => {
    const db = await getDb();
    const [project] = await db.insert(schema.videoProjects).values({ title: "Empty", brief: "b" }).returning();
    const wf = await startWorkflow({ objective: "x", title: "x", source: "video_studio", meta: { videoProjectId: project.id }, tasks: [{ key: "t", agent_id: "strategy", title: "Plan", instructions: "Plan", depends_on: [], review: false }] });
    await waitForWorkflow(wf.id);
    const [row] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, project.id));
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/storyboard/);
  });
});

describe("analytics", () => {
  it("parses wide CSV files and reports what it skipped", () => {
    const r = parseMetricsCsv("Date,Channel,Impressions,Clicks\n2026-10-01,LinkedIn,\"1,200\",30\n25-10-2026,Instagram,500,x\nbad-date,LinkedIn,1,1\n2026-02-31,LinkedIn,1,1");
    expect(r.metrics).toEqual(["impressions", "clicks"]);
    expect(r.rows.find((x) => x.date === "2026-10-01" && x.metric === "impressions")!.value).toBe(1200);
    expect(r.rows.find((x) => x.date === "2026-10-25")).toBeTruthy();
    expect(r.rows.filter((x) => x.metric === "clicks")).toHaveLength(1);
    expect(r.skipped).toBe(2);
  });
  it("rejects unusable CSV files with clear messages", () => {
    expect(() => parseMetricsCsv("a,b\n1,2")).toThrow(/column named date/);
    expect(() => parseMetricsCsv("date\n2026-01-01")).toThrow(/number column/);
    expect(() => parseMetricsCsv("date,clicks\nnope,1")).toThrow(/No usable rows/);
  });
  it("shows nothing until data exists, and labels sample data", async () => {
    const db = await getDb();
    await db.delete(schema.metricImports);
    expect((await getAnalytics({})).totals).toEqual([]);
    expect(await metricsSummaryForAgent()).toBeNull();
    await importMetricsCsv("real.csv", "date,clicks\n2026-01-01,5\n2026-01-02,7", null);
    const data = await getAnalytics({});
    expect(data.containsSample).toBe(false);
    expect(data.totals[0]).toMatchObject({ metric: "clicks", total: 12 });
    await loadSampleData();
    expect((await getAnalytics({})).containsSample).toBe(true);
    expect(await metricsSummaryForAgent()).toContain("NOT real");
    await db.delete(schema.metricImports);
    expect((await getAnalytics({})).totals).toEqual([]);
  });
});

describe("settings and integrations", () => {
  it("stores keys encrypted", async () => {
    await saveSecret("test.key", "super-secret-value");
    const db = await getDb();
    const [row] = await db.select().from(schema.secrets).where(eq(schema.secrets.key, "test.key"));
    expect(row.ciphertext).not.toContain("super-secret");
    expect(await getSecret("test.key")).toBe("super-secret-value");
    await saveSecret("test.key", null);
    expect(await getSecret("test.key")).toBeNull();
  });
  it("uses a saved key when no environment value is set", async () => {
    const saved = { ...process.env };
    delete process.env.LLM_PROVIDER;
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_MODEL;
    delete process.env.LLM_BASE_URL;
    await setSetting("llm", { provider: "groq", model: "", baseUrl: "" });
    expect((await getLlmConfig()).problem).toMatch(/Add your Groq API key/);
    await saveSecret("llm.apiKey", "gsk_abc");
    const cfg = await getLlmConfig();
    expect(cfg).toMatchObject({ provider: "groq", apiKey: "gsk_abc", problem: null, model: "openai/gpt-oss-120b" });
    expect(cfg.baseUrl).toBe("https://api.groq.com/openai/v1");
    await saveSecret("llm.apiKey", null);
    await setSetting("llm", {});
    Object.assign(process.env, saved);
  });
  it("reports honest integration statuses", async () => {
    const list = await listIntegrations();
    expect(list.find((i) => i.id === "video-local")!.status).toBe("connected");
    // Instagram publishing is built now, and stays unset until a Meta token and account are added.
    expect(list.filter((i) => i.id === "instagram")).toHaveLength(1);
    expect(list.find((i) => i.id === "instagram")!.status).toBe("not_configured");
    expect(list.find((i) => i.id === "ga4")!.status).toBe("not_built");
    expect(list.find((i) => i.id === "image")!.status).toBe("not_configured");
    expect(new Set(list.map((i) => i.id)).size).toBe(list.length);
  });
});
