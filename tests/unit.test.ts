import { describe, expect, it } from "vitest";
import { requestedWaitMs } from "@/ai/llm";
import { extractJson, parseAgentOutput, salvageOutput } from "@/ai/output";
import { assertPublicUrl, htmlToText, isPrivateAddress } from "@/ai/tools";
import { contentMatchesType, extractText } from "@/lib/extract";
import { createSessionToken, decrypt, encrypt, readSessionToken } from "@/lib/crypto";
import { validatePlanTasks, type PlanTask } from "@/orchestrator/plan";
import { WORKFLOW_TEMPLATES } from "@/orchestrator/templates";
import { DEFAULT_AGENTS } from "@/ai/agent-definitions";
import { toOrQuery } from "@/services/resources";

const t = (key: string, depends_on: string[] = [], agent_id = "research"): PlanTask => ({ key, agent_id, title: key, instructions: key, depends_on, review: false });

describe("plan validation", () => {
  const agents = ["research", "strategy"];
  it("accepts a valid plan", () => expect(() => validatePlanTasks([t("a"), t("b", ["a"])], agents, 5)).not.toThrow());
  it("rejects a cycle", () => expect(() => validatePlanTasks([t("a", ["b"]), t("b", ["a"])], agents, 5)).toThrow(/circular/));
  it("rejects self dependency", () => expect(() => validatePlanTasks([t("a", ["a"])], agents, 5)).toThrow(/itself/));
  it("rejects unknown dependency", () => expect(() => validatePlanTasks([t("a", ["zzz"])], agents, 5)).toThrow(/does not exist/));
  it("rejects unknown agent", () => expect(() => validatePlanTasks([t("a", [], "nope")], agents, 5)).toThrow(/unknown or disabled/));
  it("rejects duplicates", () => expect(() => validatePlanTasks([t("a"), t("a")], agents, 5)).toThrow(/twice/));
  it("rejects too many tasks", () => expect(() => validatePlanTasks([t("a"), t("b")], agents, 1)).toThrow(/limit/));
  it("all built-in templates are valid", () => {
    const ids = DEFAULT_AGENTS.map((a) => a.id);
    for (const template of WORKFLOW_TEMPLATES) expect(() => validatePlanTasks(template.build("x"), ids, 12)).not.toThrow();
  });
});

describe("structured output", () => {
  const good = JSON.stringify({ summary: "s", body_markdown: "b" });
  it("reads plain JSON", () => expect(extractJson(good)).toMatchObject({ summary: "s" }));
  it("reads fenced JSON", () => expect(extractJson("Here:\n```json\n" + good + "\n```")).toMatchObject({ summary: "s" }));
  it("reads JSON with surrounding text", () => expect(extractJson(`Sure! ${good} Done.`)).toMatchObject({ summary: "s" }));
  it("rejects non-JSON", () => expect(() => extractJson("no json here")).toThrow());
  it("rejects output with no content", () => expect(() => parseAgentOutput(JSON.stringify({ summary: "s" }))).toThrow());
  it("downgrades unknown evidence labels to assumption", () => {
    const out = parseAgentOutput(JSON.stringify({ summary: "s", body_markdown: "b", evidence: [{ claim: "c", status: "definitely true" }] }));
    expect(out.evidence[0].status).toBe("assumption");
  });
});

describe("security helpers", () => {
  it("encrypts and decrypts", () => {
    const c = encrypt("my-api-key");
    expect(c).not.toContain("my-api-key");
    expect(decrypt(c)).toBe("my-api-key");
  });
  it("detects tampered ciphertext", () => {
    const parts = encrypt("secret").split(".");
    parts[2] = Buffer.from("tampered").toString("base64");
    expect(() => decrypt(parts.join("."))).toThrow();
  });
  it("validates session tokens", () => {
    const data = { userId: "6a1f6f0e-6f0a-4d38-9a39-0d9b7d0c1a11", workspaceId: "owner", tokenVersion: 0 };
    const token = createSessionToken(data);
    expect(readSessionToken(token)).toEqual(data);
    expect(readSessionToken(token + "x")).toBeNull();
    expect(readSessionToken(undefined)).toBeNull();
    expect(readSessionToken(createSessionToken(data, 0))).toBeNull();
  });
  it("blocks private network addresses", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    await expect(assertPublicUrl("http://localhost:3000")).rejects.toThrow();
    await expect(assertPublicUrl("http://169.254.169.254/latest")).rejects.toThrow();
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow();
  });
  it("strips scripts from fetched pages", () => {
    expect(htmlToText("<p>Hello</p><script>alert(1)</script><style>x{}</style>")).toBe("Hello");
  });
});

describe("file handling", () => {
  it("rejects files whose contents do not match", () => {
    expect(contentMatchesType("pdf", Buffer.from("not a pdf"))).toBe(false);
    expect(contentMatchesType("png", Buffer.from("not a png"))).toBe(false);
    expect(contentMatchesType("txt", Buffer.from([0, 1, 2]))).toBe(false);
    expect(contentMatchesType("pdf", Buffer.from("%PDF-1.7"))).toBe(true);
  });
  it("reads text files", async () => {
    expect(await extractText("txt", Buffer.from("hello"))).toMatchObject({ status: "extracted", text: "hello" });
  });
  it("reports unreadable PDFs honestly", async () => {
    const r = await extractText("pdf", Buffer.from("%PDF-1.7 broken"));
    expect(r.status).toBe("failed");
    expect(r.text).toBe("");
  });
  it("does not claim to read images", async () => {
    expect(await extractText("png", Buffer.from([0x89]))).toMatchObject({ status: "not_applicable", text: "" });
  });
  it("builds a safe search query", () => {
    expect(toOrQuery("WebAR for real-estate! 'DROP TABLE'; --")).toBe("webar | for | real | estate | drop | table");
    expect(toOrQuery("!!")).toBe("");
  });
});

describe("real-world model output", () => {
  it("reads JSON with raw line breaks inside strings", () => {
    const raw = '{"summary":"s","body_markdown":"line one\nline two"}';
    expect(() => JSON.parse(raw)).toThrow();
    expect(parseAgentOutput(raw).body_markdown).toContain("line two");
  });
  it("recovers a response cut off before the closing brace", () => {
    const out = parseAgentOutput('{"summary":"s","body_markdown":"Long text that stops he');
    expect(out.body_markdown).toContain("Long text");
  });
  it("accepts trailing commas and fenced JSON together", () => {
    expect(parseAgentOutput('```json\n{"summary":"s","body_markdown":"b",}\n```').summary).toBe("s");
  });
  it("keeps content when fields have unexpected shapes", () => {
    const out = parseAgentOutput(JSON.stringify({ body_markdown: ["a", "b"], evidence: ["plain claim", { claim: 5 }], open_questions: "one question", deliverables: [{ body: "copy" }, { title: "empty" }], image_prompts: "a prompt" }));
    expect(out.body_markdown).toBe("a\nb");
    expect(out.summary).toBe("a\nb");
    expect(out.evidence[0]).toMatchObject({ claim: "plain claim", status: "assumption" });
    expect(out.open_questions).toEqual(["one question"]);
    expect(out.deliverables).toEqual([{ title: "Untitled", content_type: "document", platform: "", body: "copy" }]);
    expect(out.image_prompts).toEqual(["a prompt"]);
  });
  it("normalizes a loosely written video plan", () => {
    const out = parseAgentOutput(JSON.stringify({ summary: "s", body_markdown: "b", video_plan: { hook: "h", editingInstructions: ["cut", "fade"], shotList: [{ shot: "close" }], scenes: [{ durationSec: "6s", voiceover: "v" }, { durationSec: 99 }, {}] } }));
    expect(out.video_plan!.scenes.map((s) => s.durationSec)).toEqual([6, 30, 4]);
    expect(out.video_plan!.editingInstructions).toBe("cut\nfade");
    expect(out.video_plan!.shotList).toEqual(["shot: close"]);
  });
  it("keeps other work when only the video plan is unusable", () => {
    expect(parseAgentOutput(JSON.stringify({ summary: "s", body_markdown: "b", video_plan: { scenes: [] } })).video_plan).toBeNull();
  });
  it("salvages long readable text, but not fragments", () => {
    expect(salvageOutput("Readable text. ".repeat(30))!.open_questions[0]).toMatch(/not in the expected format/);
    expect(salvageOutput("short")).toBeNull();
    expect(salvageOutput(`{"broken": "${"x".repeat(300)}`)).toBeNull();
  });
  it("finds the wait a provider asks for", () => {
    expect(requestedWaitMs("7", "")).toBe(7000);
    expect(requestedWaitMs(null, '{"retryDelay": "37s"}')).toBe(37000);
    expect(requestedWaitMs(null, "Please try again in 2.5s.")).toBe(2500);
    expect(requestedWaitMs(null, "busy")).toBeNull();
  });
});
