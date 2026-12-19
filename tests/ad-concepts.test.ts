// Ember's ad concepts must survive the small format slips AI models make, instead of failing the whole batch.
import { describe, expect, it } from "vitest";
import { adBatchSchema } from "@/ads/generate";

const ad = { format: "static", template: "bold", persona: "Plant head", angle: "Safety", hook: "Train before the real machine", headline: "VR training", primaryText: "Text", cta: "LEARN_MORE", visual: {}, imagePrompt: "An operator in a VR headset" };
const scene = { onScreenText: "Hook", visual: "v", aiPrompt: "p", durationSec: 3 };

describe("reading Ember's ad concepts", () => {
  it.each([
    ["the normal shape", { ads: [ad] }],
    ["scenes set to null on a picture ad", { ads: [{ ...ad, scenes: null }] }],
    ["a bare list", [ad]],
    ["the list under another name", { concepts: [ad] }],
    ["a single ad on its own", ad],
  ])("accepts %s", (_, answer) => {
    const out = adBatchSchema.parse(answer);
    expect(out.ads).toHaveLength(1);
    expect(out.ads[0]).toMatchObject({ hook: ad.hook, format: "static" });
    expect(out.ads[0].scenes).toBeUndefined();
  });

  it("keeps the good ads and scenes and drops broken ones", () => {
    const out = adBatchSchema.parse({ ads: [{ ...ad, format: "video", scenes: [scene, "broken", scene] }, "not an ad", null] });
    expect(out.ads).toHaveLength(1);
    expect(out.ads[0].scenes).toHaveLength(2);
  });

  it("still fails when there is no ad at all", () => {
    expect(adBatchSchema.safeParse({ ads: [] }).success).toBe(false);
    expect(adBatchSchema.safeParse({ note: "sorry" }).success).toBe(false);
  });
});
