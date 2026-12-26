// The skill library: short guides that join a request only when it needs them.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/db";
import { fitRequest } from "@/ai/compact";
import { buildSystemPrompt } from "@/ai/runner";
import { SKILLS, skillsFor, skillText } from "@/ai/skills";
import { runInWorkspace } from "@/workspace/context";

const ids = (text: string) => skillsFor(text).map((s) => s.id);

afterAll(async () => {
  await closeDb();
});

describe("skill library", () => {
  it("finds the skill a request needs", () => {
    expect(ids("Write a landing page for our course")[0]).toBe("landing-page");
    expect(ids("Make a welcome sequence of emails for new subscribers")[0]).toBe("email");
    expect(ids("Plan the launch of our new product")[0]).toBe("launch");
    expect(ids("How do we reduce churn?")[0]).toBe("retention");
    expect(ids("Compare us with our competitors")[0]).toBe("comparison");
    expect(ids("Hamare course ka price kya rakhein?")[0]).toBe("pricing-offer");
  });

  it("adds nothing to an ordinary request, and never more than two", () => {
    expect(skillText("Grow our reach this week")).toBe("");
    expect(ids("Enterprise relaunched pressure")).toEqual([]);
    expect(skillsFor("launch email landing page price event survey referral").length).toBe(2);
  });

  it("keeps every guide short, unique and free of the owner's company", () => {
    expect(new Set(SKILLS.map((s) => s.id)).size).toBe(SKILLS.length);
    for (const s of SKILLS) {
      expect(s.guide.length, s.id).toBeLessThan(1100);
      expect(s.guide, s.id).not.toMatch(/plinkmind|\bXR\b|\bVR\b/i);
    }
  });

  it("reaches the agents in every workspace, and is left out for a small AI plan", async () => {
    await runInWorkspace({ id: randomUUID(), owner: false }, async () => {
      const db = await getDb();
      const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, "seo-content"));
      const { system } = await buildSystemPrompt(agent, "chat", "Write a landing page", [], false);
      expect(system).toContain("One page, one goal, one button");
      const small = fitRequest({ system, messages: [{ role: "user", content: "Write a landing page" }], maxTokens: 500 }, { limit: 3500, requested: Math.ceil(system.length / 4.4) });
      expect(small?.system ?? "").not.toContain("One page, one goal, one button");
    });
  });
});
