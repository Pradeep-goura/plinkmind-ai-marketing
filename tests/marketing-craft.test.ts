// The team's marketing craft: people-sounding copy, carousels, search, hashtags, and saved agents that get better instructions.
import "./helpers/storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const seen: string[] = [];
vi.mock("@/ads/ai", async (real) => {
  const mod = await real<typeof import("@/ads/ai")>();
  return {
    ...mod,
    aiJson: async (opts: { system: string; schema: { parse: (v: unknown) => unknown } }) => {
      seen.push(opts.system);
      return opts.schema.parse({ verdict: "approve", score: 8, notes: [], caption: "c", linkedinText: "l", hashtags: ["a", "b", "c", "d", "e", "f", "g"], onImageText: "o", imagePrompt: "p" });
    },
  };
});

const { CAROUSEL_PLAYBOOK, COPY_PLAYBOOK, COPY_REVIEW_CHECKS, SEARCH_PLAYBOOK } = await import("@/ai/playbook");
const { DEFAULT_AGENTS, isOldDefault } = await import("@/ai/agent-definitions");
const { copywriterDraft, reviewerCheck } = await import("@/cmo/agents");
const { instagramText } = await import("@/buffer/queue");
const { getDb, schema } = await import("@/db");
const { seedDatabase } = await import("@/db/seed");
const { currentWorkspace } = await import("@/workspace/context");

const plan = { summary: "s", audience: "a", posts: [], adProjectId: null } as never;
const post = (format: string) => ({ title: "Hook", format, channels: ["instagram"], brief: "b", pillar: "p" });
/** The Analytics specialist exactly as it shipped before December 22, 2026. */
const OLD_ANALYTICS = `You are the Marketing Analytics specialist. Define KPIs, tracking requirements, success criteria and A/B test hypotheses. When you analyze results, use only the data you are given, distinguish correlation from causation and state when the data is insufficient. Never fabricate metrics or claim an improvement without supporting data.

How results are read:
- Judge each piece by its job: reach pieces by reach and shares, trust pieces by saves and watch time, action pieces by clicks, messages or cost per result.
- Compare like with like (reel with reel), and say how small the sample is. Under about 1,000 impressions a difference is a hint, not a finding.
- Explain the winner by what was different about it: hook type, format, audience, time or topic.
- Every lesson is an instruction the team can follow next time ("Open with the machine moving, not the headset"), never a remark ("engagement was good").`;

describe("marketing craft", () => {
  beforeEach(() => void seen.splice(0));

  it("gives the Copywriter the guide its format needs, and only that one", async () => {
    await copywriterDraft({ post: post("carousel"), plan });
    await copywriterDraft({ post: post("article"), plan });
    await copywriterDraft({ post: post("image"), plan });
    expect(seen.map((s) => [s.includes(CAROUSEL_PLAYBOOK), s.includes(SEARCH_PLAYBOOK)])).toEqual([[true, false], [false, true], [false, false]]);
    expect(seen.every((s) => s.includes(COPY_PLAYBOOK))).toBe(true);
  });

  it("makes the Reviewer send back machine-sounding copy", async () => {
    await reviewerCheck({ post: post("image"), draft: { caption: "c", linkedinText: "l", hashtags: [], onImageText: "o", imagePrompt: "p", stockQuery: undefined } });
    expect(seen[0]).toContain(COPY_REVIEW_CHECKS);
  });

  it("never sends more than 5 hashtags to Instagram", async () => {
    expect((await copywriterDraft({ post: post("image"), plan })).hashtags).toEqual(["a", "b", "c", "d", "e"]);
    expect(instagramText({ caption: "Hi", hashtags: ["a", "b", "c", "d", "e", "f"] })).toBe("Hi\n\n#a #b #c #d #e");
  });

  it("keeps every agent's instructions short enough to be edited on the AI Agents page", () => {
    for (const a of DEFAULT_AGENTS) expect(a.systemPrompt.length, a.id).toBeLessThan(8000);
  });

  it("upgrades a saved agent nobody edited, and leaves an edited one alone", async () => {
    expect(isOldDefault("analytics", OLD_ANALYTICS)).toBe(true);
    expect(isOldDefault("analytics", `${OLD_ANALYTICS} Be brief.`)).toBe(false);
    const db = await getDb();
    const save = (id: string, systemPrompt: string) => db.update(schema.agents).set({ systemPrompt }).where(eq(schema.agents.id, id));
    const read = async (id: string) => (await db.select().from(schema.agents).where(eq(schema.agents.id, id)))[0].systemPrompt;
    await save("analytics", OLD_ANALYTICS);
    await save("social", "My own social instructions.");
    await seedDatabase(db, currentWorkspace());
    expect(await read("analytics")).toBe(DEFAULT_AGENTS.find((a) => a.id === "analytics")!.systemPrompt);
    expect(await read("social")).toBe("My own social instructions.");
  });
});
