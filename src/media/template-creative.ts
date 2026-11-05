// Makes real PNG graphics with no external API: branded text layouts, optionally over a photo.
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export const CREATIVE_SIZES: Record<string, { label: string; width: number; height: number }> = {
  square: { label: "Square post, 1080 × 1080", width: 1080, height: 1080 },
  portrait: { label: "Portrait post, 1080 × 1350", width: 1080, height: 1350 },
  story: { label: "Story or Reel, 1080 × 1920", width: 1080, height: 1920 },
  landscape: { label: "Banner, 1920 × 1080", width: 1920, height: 1080 },
  linkedin: { label: "LinkedIn link image, 1200 × 627", width: 1200, height: 627 },
};

function escapeXml(text: string) {
  return text.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if ((line + " " + word).trim().length > maxChars && line) {
        lines.push(line);
        line = word;
      } else line = (line + " " + word).trim();
    }
    if (line) lines.push(line);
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
};

/** Returns the white logo as a PNG at the requested height, or null if the file is missing. */
async function logoLayer(height: number) {
  try {
    const svg = await readFile(path.join(process.cwd(), "public", "brand", "logo-white.svg"));
    return await sharp(svg, { density: 300 }).resize({ height }).png().toBuffer();
  } catch {
    return null;
  }
}

export async function renderCreative(input: CreativeInput): Promise<Buffer> {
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
  const family = "Inter, Helvetica, Arial, DejaVu Sans, sans-serif";

  const headingSvg = headingLines
    .map((line, i) => `<text x="${margin}" y="${top + i * headingLeading}" font-family="${family}" font-size="${headingSize}" font-weight="700" fill="#FFFFFF">${escapeXml(line)}</text>`)
    .join("");
  const bodyTop = top + headingLines.length * headingLeading + bodySize * 0.45;
  const bodySvg = bodyLines
    .map((line, i) => `<text x="${margin}" y="${bodyTop + i * bodyLeading}" font-family="${family}" font-size="${bodySize}" fill="#FFFFFF" fill-opacity="0.88">${escapeXml(line)}</text>`)
    .join("");
  const footerSvg = input.footer
    ? `<text x="${margin}" y="${height - bottomSafe + margin * 0.25}" font-family="${family}" font-size="${Math.round(bodySize * 0.8)}" font-weight="600" fill="#FFFFFF">${escapeXml(input.footer)}</text>`
    : "";

  // A photo gets a dark gradient so the text stays readable. Without one, two offset planes add depth.
  const backdrop = input.background
    ? `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.2" stop-color="${ink}" stop-opacity="0.05"/><stop offset="0.75" stop-color="${ink}" stop-opacity="0.9"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#fade)"/>`
    : `<rect width="${width}" height="${height}" fill="${ink}"/>
       <polygon points="${width * 0.42},0 ${width},0 ${width},${height * 0.62}" fill="${primary}"/>
       <polygon points="${width * 0.72},0 ${width},0 ${width},${height * 0.3}" fill="#FFFFFF" fill-opacity="0.14"/>`;

  const logoHeight = Math.round(Math.min(width, height) * 0.09);
  const logo = input.showLogo ? await logoLayer(logoHeight) : null;
  const logoLayers = logo ? [{ input: logo, left: margin, top: Math.round(margin * 0.8) }] : [];
  // The logo sits at the top, so a photo also needs a dark band there to keep it visible.
  const topShade = input.background && logo ? `<defs><linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ink}" stop-opacity="0.75"/><stop offset="1" stop-color="${ink}" stop-opacity="0"/></linearGradient></defs><rect width="${width}" height="${margin * 3}" fill="url(#top)"/>` : "";

  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${backdrop}${topShade}${headingSvg}${bodySvg}${footerSvg}</svg>`);
  if (input.background) {
    return sharp(input.background).resize(width, height, { fit: "cover" }).composite([{ input: svg }, ...logoLayers]).png().toBuffer();
  }
  const base = sharp(svg);
  return logoLayers.length ? sharp(await base.png().toBuffer()).composite(logoLayers).png().toBuffer() : base.png().toBuffer();
}
