// Makes real PNG graphics with no external API: branded text layouts, optionally over a photo.
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { CreativeStyle } from "@/db/schema";

export const CREATIVE_SIZES: Record<string, { label: string; width: number; height: number }> = {
  square: { label: "Square post, 1080 × 1080", width: 1080, height: 1080 },
  portrait: { label: "Portrait post, 1080 × 1350", width: 1080, height: 1350 },
  story: { label: "Story or Reel, 1080 × 1920", width: 1080, height: 1920 },
  landscape: { label: "Banner, 1920 × 1080", width: 1920, height: 1080 },
  linkedin: { label: "LinkedIn link image, 1200 × 627", width: 1200, height: 627 },
};

/** When a photo is cut to size, keep its most eye-catching part (the subject) instead of the exact centre. */
export const FOCUS = sharp.strategy.attention;

function escapeXml(text: string) {
  return text.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const own: string[] = [];
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if ((line + " " + word).trim().length > maxChars && line) {
        own.push(line);
        line = word;
      } else line = (line + " " + word).trim();
    }
    if (line) own.push(line);
    // A single word left alone on a paragraph's last line (a widow) looks broken, so it takes a word from the line above.
    const last = own.length - 1;
    if (last > 0 && !own[last].includes(" ")) {
      const above = own[last - 1].split(" ");
      const moved = `${above.at(-1)} ${own[last]}`;
      if (above.length >= 3 && moved.length <= maxChars) {
        own[last - 1] = above.slice(0, -1).join(" ");
        own[last] = moved;
      }
    }
    lines.push(...own);
  }
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[.,;:]?$/, "")}…`;
    return kept;
  }
  return lines;
}

function validColor(color: string | undefined, fallback: string) {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

export type CreativeInput = {
  width: number;
  height: number;
  heading: string;
  body?: string;
  footer?: string;
  primaryColor?: string;
  inkColor?: string;
  background?: Buffer | null;
  showLogo?: boolean;
  /** A see-through layer with only the text and logo, to lay over moving footage. */
  overlayOnly?: boolean;
  /** A small label in the top right corner, such as "AI-generated". */
  badge?: string;
  /** One of the premium layouts. Without it, the first design is drawn, as on older posts. */
  style?: CreativeStyle;
};

/** Draws a rounded label in the top right corner, sized to the frame. */
export function badgeSvg(width: number, height: number, text: string) {
  const size = Math.round(Math.min(width, height) * 0.03);
  const padX = Math.round(size * 0.8);
  const w = Math.round(text.length * size * 0.6 + padX * 2);
  const h = Math.round(size * 1.9);
  const x = width - w - Math.round(width * 0.04);
  const y = Math.round(height * 0.03);
  const safe = text.replace(/[<>&'"]/g, "");
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="#000000" fill-opacity="0.62" stroke="#FFFFFF" stroke-opacity="0.5"/><text x="${x + w / 2}" y="${y + h * 0.66}" font-family="Inter, Helvetica, Arial, DejaVu Sans, sans-serif" font-size="${size}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${safe}</text>`;
}

/** Returns the white logo as a PNG at the requested height, or null if the file is missing. */
async function logoLayer(height: number) {
  try {
    const svg = await readFile(path.join(process.cwd(), "public", "brand", "logo-white.svg"));
    return await sharp(svg, { density: 300 }).resize({ height }).png().toBuffer();
  } catch {
    return null;
  }
}

/** Where everything sits on a creative. Shared by the flat picture and the editable layers, so both look the same. */
function layoutOf(input: CreativeInput) {
  const { width, height } = input;
  const primary = validColor(input.primaryColor, "#3A2BE0");
  const ink = validColor(input.inkColor, "#14123F");
  const margin = Math.round(width * 0.08);
  const usable = width - margin * 2;
  // Short lines can be larger, because they are what people read first.
  const headingScale = input.heading.length <= 28 ? 0.115 : input.heading.length <= 60 ? 0.095 : 0.078;
  const headingSize = Math.round(Math.min(width, height * 0.9) * headingScale);
  const bodySize = Math.round(headingSize * 0.46);
  const headingLines = wrapText(input.heading, Math.floor(usable / (headingSize * 0.54)), 6);
  const bodyLines = wrapText(input.body ?? "", Math.floor(usable / (bodySize * 0.52)), 9);
  const headingLeading = Math.round(headingSize * 1.12);
  const bodyLeading = Math.round(bodySize * 1.42);
  const blockHeight = headingLines.length * headingLeading + (bodyLines.length ? bodySize + bodyLines.length * bodyLeading : 0);
  const footerSpace = input.footer ? Math.round(bodySize * 2.6) : 0;
  // Tall formats keep text above the area that Reels and Stories cover with their controls.
  const bottomSafe = height / width > 1.5 ? Math.round(height * 0.2) : margin;
  const top = Math.max(margin + headingSize, height - bottomSafe - footerSpace - blockHeight + headingSize * 0.6);
  return {
    primary, ink, margin, usable, headingSize, bodySize, headingLines, bodyLines, headingLeading, bodyLeading, top,
    bodyTop: top + headingLines.length * headingLeading + bodySize * 0.45,
    footerSize: Math.round(bodySize * 0.8),
    footerY: height - bottomSafe + margin * 0.25,
    logoHeight: Math.round(Math.min(width, height) * 0.09),
    logoTop: Math.round(margin * 0.8),
  };
}

/** The colour design, or the shade that keeps text readable over a photo. */
function backdropSvg(input: CreativeInput, { primary, ink, margin }: { primary: string; ink: string; margin: number }, logo: boolean) {
  const { width, height } = input;
  // A photo gets a dark gradient so the text stays readable. Without one, two offset planes add depth.
  const hasText = Boolean(input.heading.trim() || input.body?.trim() || input.footer);
  const backdrop = input.overlayOnly
    ? hasText
      ? `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="${ink}" stop-opacity="0"/><stop offset="0.85" stop-color="${ink}" stop-opacity="0.8"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#fade)"/>`
      : ""
    : input.background
    ? `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.2" stop-color="${ink}" stop-opacity="0.05"/><stop offset="0.75" stop-color="${ink}" stop-opacity="0.9"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#fade)"/>`
    : `<rect width="${width}" height="${height}" fill="${ink}"/>
       <polygon points="${width * 0.42},0 ${width},0 ${width},${height * 0.62}" fill="${primary}"/>
       <polygon points="${width * 0.72},0 ${width},0 ${width},${height * 0.3}" fill="#FFFFFF" fill-opacity="0.14"/>`;
  // The logo sits at the top, so a photo also needs a dark band there to keep it visible.
  const topShade = (input.background || input.overlayOnly) && logo ? `<defs><linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ink}" stop-opacity="0.75"/><stop offset="1" stop-color="${ink}" stop-opacity="0"/></linearGradient></defs><rect width="${width}" height="${margin * 3}" fill="url(#top)"/>` : "";
  return `${backdrop}${topShade}`;
}

export type CreativeText = { text: string; x: number; y: number; w: number; h: number; size: number; leading: number; bold: boolean; opacity: number; anchor: "top" | "bottom"; font?: string; color?: string; centred?: boolean };
export type CreativeLayers = {
  /** The photo, cut to size. Null for a design without one. */
  photo: Buffer | null;
  /** The see-through dark shade over a photo, or the whole colour design without one. */
  shade: Buffer;
  /** Text boxes in pixels. The heading grows upward from its bottom edge. */
  texts: CreativeText[];
  logo: { data: Buffer; x: number; y: number; w: number; h: number } | null;
};

/** The same creative as renderCreative, in separate pieces that a design program can edit. */
export async function creativeLayers(input: CreativeInput): Promise<CreativeLayers> {
  if (input.style) return (await import("./premium")).premiumLayers(input, input.style);
  const { width, height } = input;
  const l = layoutOf(input);
  const photo = input.background ? await sharp(input.background).resize(width, height, { fit: "cover", position: FOCUS }).flatten({ background: l.ink }).jpeg({ quality: 92 }).toBuffer() : null;
  const logoData = input.showLogo ? await logoLayer(l.logoHeight) : null;
  const shade = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${backdropSvg(input, l, Boolean(logoData))}</svg>`)).png().toBuffer();
  const texts: CreativeText[] = [];
  const add = (text: string, lines: string[], baseline: number, size: number, leading: number, rest: Partial<CreativeText>) => {
    if (!lines.length) return;
    // The full text, unless the picture had to shorten it.
    const shown = lines.at(-1)!.endsWith("…") ? lines.join(" ") : text.trim();
    texts.push({ text: shown, x: l.margin, y: Math.round(baseline - size), w: l.usable, h: Math.round(lines.length * leading + size * 0.1), size, leading, bold: true, opacity: 1, anchor: "top", ...rest });
  };
  add(input.heading, l.headingLines, l.top, l.headingSize, l.headingLeading, { anchor: "bottom" });
  add(input.body ?? "", l.bodyLines, l.bodyTop, l.bodySize, l.bodyLeading, { bold: false, opacity: 0.88 });
  add(input.footer ?? "", input.footer ? [input.footer] : [], l.footerY, l.footerSize, Math.round(l.footerSize * 1.3), {});
  const size = logoData ? await sharp(logoData).metadata() : null;
  return { photo, shade, texts, logo: logoData && size ? { data: logoData, x: l.margin, y: l.logoTop, w: size.width!, h: size.height! } : null };
}

export async function renderCreative(input: CreativeInput): Promise<Buffer> {
  if (input.style) return (await import("./premium")).renderPremium(input, input.style);
  const { width, height } = input;
  const l = layoutOf(input);
  const { margin, headingSize, bodySize, headingLines, bodyLines, headingLeading, bodyLeading, top, bodyTop } = l;
  const family = "Inter, Helvetica, Arial, DejaVu Sans, sans-serif";

  const headingSvg = headingLines
    .map((line, i) => `<text x="${margin}" y="${top + i * headingLeading}" font-family="${family}" font-size="${headingSize}" font-weight="700" fill="#FFFFFF">${escapeXml(line)}</text>`)
    .join("");
  const bodySvg = bodyLines
    .map((line, i) => `<text x="${margin}" y="${bodyTop + i * bodyLeading}" font-family="${family}" font-size="${bodySize}" fill="#FFFFFF" fill-opacity="0.88">${escapeXml(line)}</text>`)
    .join("");
  const footerSvg = input.footer
    ? `<text x="${margin}" y="${l.footerY}" font-family="${family}" font-size="${l.footerSize}" font-weight="600" fill="#FFFFFF">${escapeXml(input.footer)}</text>`
    : "";

  const logo = input.showLogo ? await logoLayer(l.logoHeight) : null;
  const logoLayers = logo ? [{ input: logo, left: margin, top: l.logoTop }] : [];

  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${backdropSvg(input, l, Boolean(logo))}${headingSvg}${bodySvg}${footerSvg}${input.badge ? badgeSvg(width, height, input.badge) : ""}</svg>`);
  if (input.overlayOnly) {
    const clear = { create: { width, height, channels: 4 as const, background: { r: 0, g: 0, b: 0, alpha: 0 } } };
    return sharp(clear).composite([{ input: svg }, ...logoLayers]).png().toBuffer();
  }
  if (input.background) {
    return sharp(input.background).resize(width, height, { fit: "cover", position: FOCUS }).composite([{ input: svg }, ...logoLayers]).png().toBuffer();
  }
  const base = sharp(svg);
  return logoLayers.length ? sharp(await base.png().toBuffer()).composite(logoLayers).png().toBuffer() : base.png().toBuffer();
}
