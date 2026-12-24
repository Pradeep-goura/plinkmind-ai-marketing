// Sets text in the app's own typefaces, as outlines. The picture then looks the same on every computer, with no
// font to install. A line with letters these typefaces do not have (such as Hindi) uses a system font instead.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse, type Font } from "opentype.js";
import type { CreativeFont } from "@/db/schema";

const FILES = {
  "Inter Tight": { folder: "inter-tight", weights: [400, 500, 600] },
  "Instrument Serif": { folder: "instrument-serif", weights: [400] },
  "Space Grotesk": { folder: "space-grotesk", weights: [500] },
  Anton: { folder: "anton", weights: [400] },
} as const;

export type Face = { family: keyof typeof FILES; weight: number; /** Space between letters, as a share of the size. */ tracking: number; leading: number; capitals?: boolean };

export const HEADINGS: Record<CreativeFont, Face> = {
  clean: { family: "Inter Tight", weight: 500, tracking: -0.022, leading: 1.08 },
  serif: { family: "Instrument Serif", weight: 400, tracking: -0.012, leading: 1.02 },
  tech: { family: "Space Grotesk", weight: 500, tracking: -0.032, leading: 1.06 },
  poster: { family: "Anton", weight: 400, tracking: 0, leading: 1.08, capitals: true },
};
export const BODY: Face = { family: "Inter Tight", weight: 400, tracking: -0.005, leading: 1.4 };
export const LABEL: Face = { family: "Inter Tight", weight: 500, tracking: 0.06, leading: 1.4 };

const SYSTEM = "Inter, Helvetica, Arial, Nirmala UI, Noto Sans Devanagari, DejaVu Sans, sans-serif";
const cache = new Map<string, Promise<Font[]>>();

/** The typeface's two files: Latin letters, then accented letters and signs such as the rupee. */
function load(face: Face) {
  const key = `${face.family} ${face.weight}`;
  let fonts = cache.get(key);
  if (!fonts) {
    const { folder } = FILES[face.family];
    fonts = Promise.all(["latin", "latin-ext"].map(async (set) => {
      const file = await readFile(path.join(process.cwd(), "node_modules", "@fontsource", folder, "files", `${folder}-${set}-${face.weight}-normal.woff`));
      return parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    }));
    // A failed read is tried again next time.
    fonts.catch(() => cache.delete(key));
    cache.set(key, fonts);
  }
  return fonts;
}

export type Setter = {
  /** False when the line needs a system font, whose letters may be taller. */
  has(line: string): boolean;
  width(line: string, size: number): number;
  /** One line as SVG. "x" is its left edge, or its middle when centred. */
  draw(line: string, x: number, baseline: number, size: number, fill: string, opacity?: number, centred?: boolean): string;
};

const escapeXml = (t: string) => t.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

export async function setterFor(face: Face): Promise<Setter> {
  // A sign the typeface lacks, such as the rupee in the serif, comes from the text typeface.
  const fonts = [...(await load(face)), ...(await load({ ...BODY, weight: 500 }))];
  /** Each letter with its font and place, or null when a letter is missing. */
  const place = (line: string, size: number) => {
    const out: { font: Font; glyph: ReturnType<Font["charToGlyph"]>; x: number }[] = [];
    let x = 0;
    for (const char of line) {
      const font = fonts.find((f) => f.charToGlyphIndex(char) > 0);
      if (!font) return null;
      const glyph = font.charToGlyph(char);
      const before = out.at(-1);
      if (before?.font === font) x += (font.getKerningValue(before.glyph, glyph) * size) / font.unitsPerEm;
      out.push({ font, glyph, x });
      x += ((glyph.advanceWidth ?? 0) * size) / font.unitsPerEm + face.tracking * size;
    }
    return { glyphs: out, width: Math.max(0, x - face.tracking * size) };
  };
  // Without the letters' real widths, a careful guess. Emoji are wide.
  const guess = (line: string, size: number) => [...line].reduce((n, c) => n + (/\p{Extended_Pictographic}/u.test(c) ? 1.3 : /\p{M}/u.test(c) ? 0.15 : 0.62), 0) * size;
  return {
    has: (line) => place(line, 10) !== null,
    width: (line, size) => place(line, size)?.width ?? guess(line, size),
    draw(line, x, baseline, size, fill, opacity = 1, centred = false) {
      const set = place(line, size);
      if (!set) return `<text x="${x}" y="${baseline}" font-family="${SYSTEM}" font-size="${size}" font-weight="${Math.max(500, face.weight)}" fill="${fill}" fill-opacity="${opacity}" text-anchor="${centred ? "middle" : "start"}">${escapeXml(line)}</text>`;
      const left = centred ? x - set.width / 2 : x;
      return `<path fill="${fill}" fill-opacity="${opacity}" d="${set.glyphs.map((g) => g.glyph.getPath(left + g.x, baseline, size).toPathData(1)).join("")}"/>`;
    },
  };
}

/** Breaks text into lines no wider than "width", then evens them out so no line is left with one lonely word. */
export function breakLines(text: string, width: number, measure: (line: string) => number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const fill = (limit: number) => {
    const lines: string[] = [];
    for (const word of words) {
      const next = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && measure(next) <= limit) lines[lines.length - 1] = next;
      else lines.push(word);
    }
    return lines;
  };
  const lines = fill(width);
  let low = width * 0.4;
  let high = width;
  for (let i = 0; i < 9 && lines.length > 1; i++) {
    const mid = (low + high) / 2;
    if (fill(mid).length <= lines.length && fill(mid).every((l) => measure(l) <= mid)) high = mid;
    else low = mid;
  }
  return lines.length > 1 ? fill(high) : lines;
}
