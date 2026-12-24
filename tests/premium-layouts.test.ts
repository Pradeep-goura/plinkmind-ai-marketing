import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { CreativeFont, CreativeLayout } from "@/db/schema";
import { captionStripHeight } from "@/media/captions";
import { creativeLayers, renderCreative } from "@/media/template-creative";
import { BODY, breakLines, HEADINGS, setterFor } from "@/media/type";

const plain = (color: string) => sharp({ create: { width: 1080, height: 1350, channels: 3, background: color } }).png().toBuffer();
const LAYOUTS: CreativeLayout[] = ["quiet", "statement", "editorial"];
const FONTS: CreativeFont[] = ["clean", "serif", "tech", "poster"];
const base = { width: 1080, height: 1350, heading: "Train before it is real", footer: "acme.test" };

describe("premium layouts", () => {
  it("draws every layout and typeface at the asked size", async () => {
    const background = await plain("#8a8f98");
    const sizes = await Promise.all(LAYOUTS.flatMap((layout) => FONTS.map(async (font) => {
      const m = await sharp(await renderCreative({ ...base, background, style: { layout, font } })).metadata();
      return [m.width, m.height];
    })));
    expect(sizes.every(([w, h]) => w === 1080 && h === 1350)).toBe(true);
  });

  it("uses dark text on a light picture and white text on a dark one, with no shade where none is needed", async () => {
    const style = { layout: "quiet", font: "clean" } as const;
    const light = await creativeLayers({ ...base, background: await plain("#f2f2f0"), style });
    const dark = await creativeLayers({ ...base, background: await plain("#0b0d14"), style });
    expect(light.texts[0].color).not.toBe("#FFFFFF");
    expect(dark.texts[0].color).toBe("#FFFFFF");
    expect((await sharp(light.shade).stats()).channels[3].max).toBe(0);
  });

  it("keeps white text readable on a mid-tone picture", async () => {
    const layers = await creativeLayers({ ...base, background: await plain("#d08040"), style: { layout: "quiet", font: "clean" } });
    const t = layers.texts[0];
    const area = await sharp(await sharp(layers.photo!).composite([{ input: layers.shade }]).png().toBuffer()).extract({ left: t.x, top: t.y + Math.round(t.h / 2), width: 300, height: 20 }).stats();
    const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = area.channels.map((c) => f(c.mean));
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const own = t.color === "#FFFFFF" ? 1.05 / (light + 0.05) : (light + 0.05) / 0.06;
    expect(own).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps all text inside the frame, even a long slide", async () => {
    const background = await plain("#20242c");
    for (const layout of LAYOUTS) {
      for (const [width, height] of [[1080, 1350], [1080, 1920], [1000, 420]]) {
        const { texts } = await creativeLayers({ width, height, heading: "What every plant manager should ask before the first training day", body: "word ".repeat(44).trim(), footer: "acme.test · 2/6", background, style: { layout, font: "clean" } });
        for (const t of texts) {
          expect(t.x).toBeGreaterThanOrEqual(0);
          expect(t.x + t.w).toBeLessThanOrEqual(width);
          expect(t.y, `${layout} ${width}x${height}`).toBeGreaterThanOrEqual(0);
          expect(t.y + t.h, `${layout} ${width}x${height}`).toBeLessThanOrEqual(height);
        }
      }
    }
  });

  it.each([[1080, 1920, 0.5], [1080, 1080, 0.4], [1920, 1080, 0.4]])("keeps the text of a %ix%i video below its spoken captions", async (width, height, middle) => {
    for (const layout of LAYOUTS) {
      const { texts } = await creativeLayers({ width, height, heading: "Hands on the controls, before day one", footer: "acme.test", overlayOnly: true, style: { layout, font: "poster" } });
      expect(Math.min(...texts.map((t) => t.y)), layout).toBeGreaterThanOrEqual(height * middle + captionStripHeight(width, height) / 2);
    }
  });

  it("leaves older pictures in their first design", async () => {
    const background = await plain("#404040");
    const { texts } = await creativeLayers({ ...base, background });
    expect(texts[0].font).toBeUndefined();
  });
});

describe("type", () => {
  it("has the rupee sign, and knows which lines need a system font", async () => {
    for (const face of [...Object.values(HEADINGS), BODY]) {
      const s = await setterFor(face);
      expect(s.has("₹499 é")).toBe(true);
      expect(s.has("असली")).toBe(false);
      expect(s.draw("<b>", 0, 10, 10, "#fff")).not.toContain("<b>");
    }
    expect((await setterFor(BODY)).draw("असली <b>", 0, 10, 10, "#fff")).toContain("&lt;b&gt;");
  });

  it("evens out lines and never widens them", () => {
    const lines = breakLines("one two three four five six seven", 20, (l) => l.length);
    expect(lines.every((l) => l.length <= 20)).toBe(true);
    expect(lines.at(-1)!.split(" ").length).toBeGreaterThan(1);
    expect(breakLines("", 20, (l) => l.length)).toEqual([]);
  });
});
