// The team is taught brand, composition, colour and type craft from the owner's course library.
import "./helpers/storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const seen: string[] = [];
vi.mock("@/ads/ai", async (real) => {
  const mod = await real<typeof import("@/ads/ai")>();
  return {
    ...mod,
    aiJson: async (opts: { system: string; schema: { parse: (v: unknown) => unknown } }) => {
      seen.push(opts.system);
      return opts.schema.parse({ verdict: "approve", score: 8, notes: [], caption: "c", linkedinText: "l", hashtags: [], onImageText: "o", imagePrompt: "p" });
    },
  };
});

const { BRAND_PLAYBOOK, COPY_PLAYBOOK, DESIGN_PLAYBOOK, DESIGN_REVIEW_CHECKS } = await import("@/ai/playbook");
const { copywriterDraft, reviewerCheck } = await import("@/cmo/agents");
const { renderCreative, wrapText } = await import("@/media/template-creative");
const { IMAGE_PROMPT_GUIDE } = await import("@/media/visual-prompts");

const plan = { summary: "s", audience: "a", posts: [], adProjectId: null } as never;
const post = { title: "Hook", format: "image", channels: ["instagram"], brief: "b", pillar: "p" };

describe("design and brand craft", () => {
  beforeEach(() => void seen.splice(0));

  it("covers the courses: brand, composition, colour and type", () => {
    expect(BRAND_PLAYBOOK).toMatch(/consisten/i);
    expect(BRAND_PLAYBOOK).toMatch(/logo/i);
    for (const idea of [/focal point/i, /rule-of-thirds/i, /leading lines/i, /negative space/i, /60%/, /complementary/i, /hierarchy/i, /typefaces/i])
      expect(DESIGN_PLAYBOOK).toMatch(idea);
    expect(IMAGE_PROMPT_GUIDE).toMatch(/focal point/);
  });

  it("covers the premium product-page craft: headline formulas, facts over adjectives, space and one accent", () => {
    for (const idea of [/number first/i, /action and its result/i, /never invent a number/i, /does not repeat the headline/i])
      expect(COPY_PLAYBOOK).toMatch(idea);
    for (const idea of [/half of the frame/i, /one accent colour/i, /claim on one side/i, /main tile/i, /crop the product/i])
      expect(DESIGN_PLAYBOOK).toMatch(idea);
    expect(DESIGN_REVIEW_CHECKS).toMatch(/more than one accent colour/i);
  });

  it("is taught to the Copywriter and checked by the Reviewer", async () => {
    await copywriterDraft({ post, plan });
    expect(seen[0]).toContain(DESIGN_PLAYBOOK);
    expect(seen[0]).toContain(BRAND_PLAYBOOK);
    await reviewerCheck({ post, draft: { caption: "c", linkedinText: "l", hashtags: [], onImageText: "o", imagePrompt: "p", stockQuery: undefined } });
    expect(seen[1]).toContain(DESIGN_REVIEW_CHECKS);
  });

  it("never leaves one word alone on a heading's last line", () => {
    expect(wrapText("Train your operators before the real machine", 20, 6)).toEqual(["Train your operators", "before the", "real machine"]);
    // Short lines above have nothing to give, and paragraphs stay apart.
    expect(wrapText("one two three four", 7, 2)).toEqual(["one two", "three…"]);
    expect(wrapText("a b c d\ne", 7, 4)).toEqual(["a b c d", "e"]);
  });

  it("keeps the subject when a photo is cut to size", async () => {
    // A wide photo with the bright subject on the far right: the crop must keep it.
    const photo = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "#101010" } })
      .composite([{ input: await sharp({ create: { width: 500, height: 1000, channels: 3, background: "#ffe600" } }).png().toBuffer(), left: 2500, top: 0 }])
      .png()
      .toBuffer();
    const out = await renderCreative({ width: 1000, height: 1000, heading: "", background: photo });
    const { data } = await sharp(out).extract({ left: 950, top: 100, width: 10, height: 10 }).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(150);
  });
});
