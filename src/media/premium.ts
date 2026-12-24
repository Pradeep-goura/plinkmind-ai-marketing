// The premium layouts: a full picture, few words set with care, and much empty space. The picture decides whether the
// text is dark or white, and how much shade it needs, so it stays readable without a heavy band over the photo.
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { CreativeStyle } from "@/db/schema";
import { badgeSvg, FOCUS, type CreativeInput, type CreativeLayers, type CreativeText } from "./template-creative";
import { captionStripHeight } from "./captions";
import { BODY, breakLines, HEADINGS, LABEL, setterFor, type Face } from "./type";

type Line = { text: string; x: number; y: number; size: number; face: Face; opacity: number; centred: boolean };
type Area = { left: number; top: number; width: number; height: number };

const DARK = "#101014";

/** Light as the eye sees it, from 0 (black) to 1 (white). */
function luminance(r: number, g: number, b: number) {
  const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const hexLuminance = (hex: string) => luminance(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16));

/** A brand's text colour, unless it is too light to shade a photo or to read on a light one. */
const inkOf = (color?: string) => (color && /^#[0-9a-f]{6}$/i.test(color) && hexLuminance(color) < 0.08 ? color : DARK);

/** The darkest and lightest parts of an area, leaving out the extreme tenth on each side. */
async function range(photo: Buffer, area: Area) {
  const meta = await sharp(photo).metadata();
  const left = Math.max(0, Math.min(meta.width! - 2, Math.round(area.left)));
  const top = Math.max(0, Math.min(meta.height! - 2, Math.round(area.top)));
  const width = Math.max(2, Math.min(meta.width! - left, Math.round(area.width)));
  const height = Math.max(2, Math.min(meta.height! - top, Math.round(area.height)));
  const { data, info } = await sharp(photo).extract({ left, top, width, height }).resize(40, 40, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const values: number[] = [];
  for (let i = 0; i < data.length; i += info.channels) values.push(info.channels >= 3 ? luminance(data[i], data[i + 1], data[i + 2]) : luminance(data[i], data[i], data[i]));
  values.sort((a, b) => a - b);
  return { low: values[Math.floor(values.length * 0.1)], high: values[Math.floor(values.length * 0.9)] };
}

type Tone = { dark: boolean; shade: number };

/** Dark text on a light, even area. Otherwise white text, with just enough shade for a 4.5 to 1 contrast. */
async function toneOf(photo: Buffer | null, area: Area, ink: string): Promise<Tone> {
  if (!photo) return { dark: false, shade: 0 };
  const { low, high } = await range(photo, area);
  const inkLight = hexLuminance(ink);
  if ((low + 0.05) / (inkLight + 0.05) >= 5) return { dark: true, shade: 0 };
  // Colours are mixed before the eye's curve is applied, so a little more than the plain sum is needed.
  const needed = high <= 0.12 ? 0.2 : 1 - ((0.12 - inkLight) / (high - inkLight)) ** (1 / 2.2);
  return { dark: false, shade: Math.min(0.92, Math.max(0.2, needed)) };
}

async function layout(input: CreativeInput, style: CreativeStyle) {
  const { width: W, height: H } = input;
  const wide = W > H;
  const tall = H / W > 1.5;
  const base = Math.min(W, H * 0.9) * (wide ? 1.3 : 1);
  const margin = Math.round(Math.min(W, H) * (wide ? 0.1 : 0.074));
  // Reels and Stories cover the top and bottom of the screen with their own controls.
  const topSafe = tall ? Math.round(H * 0.08) : margin;
  const bottomSafe = tall ? Math.round(H * 0.2) : margin;
  const centred = style.layout === "editorial";
  // Over moving footage and on tall pictures, large text keeps to the lower part, where it covers no face or caption.
  const atTop = style.layout === "statement" && !tall && !input.overlayOnly;
  const usable = (W - margin * 2) * (centred ? 0.92 : style.layout === "quiet" && !wide ? 0.88 : 1);
  const face = HEADINGS[style.font];
  const [headingSetter, bodySetter] = await Promise.all([setterFor(face), setterFor(BODY)]);
  const title = face.capitals ? input.heading.trim().toUpperCase() : input.heading.trim();
  // Hindi and other scripts have marks above and below the letters, so their lines need more room.
  const heading: Face = headingSetter.has(title.replace(/\s+/g, " ")) ? face : { ...face, leading: 1.36 };
  const body = (input.body ?? "").trim();
  const footer = (input.footer ?? "").trim();
  const labelSize = Math.max(16, Math.round(base * 0.0235));
  // The serif and the tall poster letters are narrower, so they are set larger for the same presence.
  const presence = style.font === "serif" ? 1.28 : style.font === "poster" ? 1.15 : 1;
  const start = base * presence * (style.layout === "statement" ? 0.165 : style.layout === "editorial" ? 0.092 : title.length <= 28 ? 0.08 : title.length <= 60 ? 0.07 : 0.06);
  const labelGap = footer ? labelSize * (body ? 3.4 : 2.6) : 0;
  let room = (H - topSafe - bottomSafe) * (style.layout === "statement" ? 0.62 : 0.56);
  if (input.overlayOnly) {
    // Spoken captions sit across the middle of a video, so its text stays below them.
    const captionsEnd = H * (H > W ? 0.5 : 0.4) + captionStripHeight(W, H) / 2;
    room = Math.min(room, H - bottomSafe - (centred && footer ? labelSize * 3.2 : labelGap) - captionsEnd - base * 0.02);
  }

  let size = start;
  let bodySize = 0;
  let headingLines: string[] = [];
  let bodyLines: string[] = [];
  let block = 0;
  for (let i = 0; i < 24; i++, size *= 0.94) {
    bodySize = Math.max(base * 0.026, Math.min(size * 0.5, base * 0.037));
    headingLines = title ? breakLines(title, usable, (l) => headingSetter.width(l, size)) : [];
    bodyLines = body ? body.split("\n").flatMap((p) => breakLines(p, usable, (l) => bodySetter.width(l, bodySize))) : [];
    block = headingLines.length * size * heading.leading + (bodyLines.length ? bodySize * 0.9 + bodyLines.length * bodySize * BODY.leading : 0);
    const fits = headingLines.every((l) => headingSetter.width(l, size) <= usable * 1.001);
    if (fits && block <= room && headingLines.length <= (style.layout === "statement" ? 4 : 5)) break;
  }

  const lines: Line[] = [];
  const x = centred ? W / 2 : margin;
  // Editorial has its label above the heading; the others end with it.
  const blockTop = atTop ? margin : H - bottomSafe - block - (centred ? 0 : labelGap);
  let y = blockTop + size * 0.82;
  for (const text of headingLines) {
    lines.push({ text, x, y, size, face: heading, opacity: 1, centred });
    y += size * heading.leading;
  }
  y = blockTop + headingLines.length * size * heading.leading + bodySize * 1.85;
  for (const text of bodyLines) {
    lines.push({ text, x, y, size: bodySize, face: BODY, opacity: 0.86, centred });
    y += bodySize * BODY.leading;
  }
  const rule = centred && footer && title ? { x: W / 2 - base * 0.03, y: blockTop - labelSize * 0.95, width: base * 0.06 } : null;
  if (footer) lines.push({ text: footer, x, y: centred ? blockTop - labelSize * 1.9 : H - bottomSafe - labelSize * 0.2, size: labelSize, face: LABEL, opacity: 0.86, centred });
  const top = centred && footer ? blockTop - labelSize * 3.2 : blockTop;
  const logoHeight = Math.round(Math.min(W, H) * (wide ? 0.1 : 0.062));
  return { lines, rule, margin, topSafe, bottomSafe, atTop, centred, usable, logoHeight, headingLines, bodyLines, size, bodySize, heading, area: { left: centred ? (W - usable) / 2 : margin, top, width: usable, height: Math.max(2, (atTop ? blockTop + block : H - bottomSafe) - top) } as Area };
}

async function logoAt(height: number, dark: boolean) {
  try {
    const svg = await readFile(path.join(process.cwd(), "public", "brand", dark ? "logo-dark.svg" : "logo-white.svg"));
    return await sharp(svg, { density: 300 }).resize({ height }).png().toBuffer({ resolveWithObject: true });
  } catch {
    return null;
  }
}

/** Works out the whole picture once. The flat picture and the editable layers are both made from it. */
async function compose(input: CreativeInput, style: CreativeStyle) {
  const { width: W, height: H } = input;
  const ink = inkOf(input.inkColor);
  const l = await layout(input, style);
  const photo = input.background && !input.overlayOnly ? await sharp(input.background).resize(W, H, { fit: "cover", position: FOCUS }).flatten({ background: ink }).png().toBuffer() : null;
  // Footage changes from frame to frame, so its text is always white over a fixed shade.
  const text: Tone = input.overlayOnly ? { dark: false, shade: l.lines.length ? 0.72 : 0 } : await toneOf(photo, l.area, ink);
  // White letters low in the frame need their site line readable too.
  if (!input.overlayOnly && photo && l.atTop && input.footer) {
    const foot = await toneOf(photo, { left: l.margin, top: H - l.bottomSafe - l.size, width: l.usable, height: l.size }, ink);
    if (foot.dark !== text.dark) Object.assign(text, { dark: false, shade: Math.max(text.shade, foot.shade, 0.6) });
  }

  let logo: CreativeLayers["logo"] = null;
  let logoShade = 0;
  if (input.showLogo) {
    const probe = await logoAt(l.logoHeight, false);
    if (probe) {
      const w = probe.info.width;
      // A statement fills the top, so its logo moves to the bottom right corner.
      const x = l.centred ? Math.round((W - w) / 2) : l.atTop ? W - l.margin - w : l.margin;
      const y = l.atTop ? H - l.bottomSafe - l.logoHeight : l.topSafe;
      const tone: Tone = input.overlayOnly ? { dark: false, shade: 0.5 } : l.atTop ? text : await toneOf(photo, { left: x, top: y, width: w, height: l.logoHeight }, ink);
      logoShade = tone.dark || l.atTop ? 0 : tone.shade;
      const chosen = tone.dark ? ((await logoAt(l.logoHeight, true)) ?? probe) : probe;
      logo = { data: chosen.data, x, y, w: chosen.info.width, h: chosen.info.height };
    }
  }

  const gradient = (id: string, from: number, to: number, shade: number) => {
    // The shade is full where the text starts, and fades out softly before it.
    const stops = [0, 0.35, 0.7, 1].map((t) => `<stop offset="${t}" stop-color="${ink}" stop-opacity="${(shade * t * t * (3 - 2 * t)).toFixed(3)}"/>`).join("");
    return `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${from.toFixed(1)}" x2="0" y2="${to.toFixed(1)}">${stops}</linearGradient></defs><rect width="${W}" height="${H}" fill="url(#${id})"/>`;
  };
  const shades = [
    photo || input.overlayOnly ? "" : `<rect width="${W}" height="${H}" fill="${ink}"/>`,
    text.shade > 0 ? (l.atTop ? gradient("text", l.area.top + l.area.height + H * 0.32, l.area.top + l.area.height, text.shade) : gradient("text", l.area.top - H * 0.3, l.area.top, text.shade)) : "",
    text.shade > 0 && l.atTop && (input.footer || logo) ? gradient("foot", H * 0.78, H - l.bottomSafe - l.logoHeight, text.shade) : "",
    logoShade > 0 ? gradient("logo", l.topSafe + l.logoHeight + H * 0.1, l.topSafe + l.logoHeight, logoShade * 0.8) : "",
  ].join("");
  return { l, photo, ink, logo, shades, color: text.dark ? ink : "#FFFFFF" };
}

const svgOf = (W: number, H: number, inner: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${inner}</svg>`);
const ruleSvg = (rule: { x: number; y: number; width: number } | null, color: string, H: number) => (rule ? `<rect x="${rule.x.toFixed(1)}" y="${rule.y.toFixed(1)}" width="${rule.width.toFixed(1)}" height="${Math.max(1.5, H / 900).toFixed(1)}" fill="${color}" fill-opacity="0.7"/>` : "");

export async function renderPremium(input: CreativeInput, style: CreativeStyle): Promise<Buffer> {
  const { width: W, height: H } = input;
  const c = await compose(input, style);
  const drawn = await Promise.all(c.l.lines.map(async (t) => (await setterFor(t.face)).draw(t.text, t.x, t.y, t.size, c.color, t.opacity, t.centred)));
  const svg = svgOf(W, H, `${c.shades}${ruleSvg(c.l.rule, c.color, H)}${drawn.join("")}${input.badge ? badgeSvg(W, H, input.badge) : ""}`);
  const layers = [{ input: svg, left: 0, top: 0 }, ...(c.logo ? [{ input: c.logo.data, left: c.logo.x, top: c.logo.y }] : [])];
  const base = c.photo ? sharp(c.photo) : sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  return base.composite(layers).png().toBuffer();
}

/** The same picture as renderPremium, in pieces that a design program can edit. */
export async function premiumLayers(input: CreativeInput, style: CreativeStyle): Promise<CreativeLayers> {
  const { width: W, height: H } = input;
  const c = await compose(input, style);
  const { l } = c;
  const texts: CreativeText[] = [];
  const add = (from: number, count: number, joined: string) => {
    const first = l.lines[from];
    if (!first || !count) return;
    const leading = first.size * first.face.leading;
    texts.push({
      text: joined, x: Math.round(l.centred ? (W - l.usable) / 2 : l.margin), y: Math.round(first.y - first.size * 0.95), w: Math.round(l.usable), h: Math.round(count * leading + first.size * 0.1),
      size: Math.round(first.size), leading: Math.round(leading), bold: first.face.weight >= 600, opacity: first.opacity, anchor: "top", font: first.face.family, color: c.color, centred: l.centred,
    });
  };
  // Lines are kept as they were broken, because the design program's letters may be a little wider.
  add(0, l.headingLines.length, l.headingLines.join("\n"));
  add(l.headingLines.length, l.bodyLines.length, l.bodyLines.join("\n"));
  if (input.footer?.trim()) add(l.headingLines.length + l.bodyLines.length, 1, input.footer.trim());
  return {
    photo: c.photo ? await sharp(c.photo).jpeg({ quality: 92 }).toBuffer() : null,
    shade: await sharp(svgOf(W, H, `${c.shades}${ruleSvg(l.rule, c.color, H)}`)).png().toBuffer(),
    texts,
    logo: c.logo,
  };
}
