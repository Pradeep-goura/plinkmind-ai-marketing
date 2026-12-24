// Static ad layouts drawn on this server, with no API: bold, before/after split, notes app, social post and meme.
// None of them shows a review or a quote, because invented testimonials are not allowed.
import sharp from "sharp";
import type { CreativeStyle } from "@/db/schema";
import { badgeSvg, renderCreative, wrapText } from "@/media/template-creative";

export const AD_SIZE = { width: 1080, height: 1350 };
export const STATIC_TEMPLATES = ["bold", "split", "notes", "post", "meme"] as const;
export type StaticTemplate = (typeof STATIC_TEMPLATES)[number];

const FAMILY = "Inter, Helvetica, Arial, DejaVu Sans, sans-serif";
const esc = (t: string) => t.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
const color = (c: string | undefined, fallback: string) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : fallback);

export type AdArt = {
  template: StaticTemplate;
  hook: string;
  headline: string;
  visual: Record<string, string>;
  brandName: string;
  primary?: string;
  ink?: string;
  background?: Buffer | null;
  /** The Plinkmind logo is only added to Plinkmind's own ads. */
  showLogo?: boolean;
  /** Adds a visible "AI-generated" label, used whenever an AI creator appears. */
  aiLabel?: boolean;
  /** The brand's own text style. Without it, "bold" keeps its first design. */
  style?: CreativeStyle;
};

function lines(text: string, x: number, y: number, size: number, leading: number, maxChars: number, maxLines: number, fill: string, weight = 400, anchor = "start") {
  return wrapText(text, maxChars, maxLines)
    .map((l, i) => `<text x="${x}" y="${y + i * leading}" font-family="${FAMILY}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(l)}</text>`)
    .join("");
}

const svgPng = (body: string, w = AD_SIZE.width, h = AD_SIZE.height) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)).png().toBuffer();

/** Before and after, side by side: the problem in grey, the brand's answer in its own color. */
function split(a: AdArt, primary: string, ink: string) {
  const { width: W, height: H } = AD_SIZE;
  const half = H / 2;
  return svgPng(`
    <rect width="${W}" height="${H}" fill="#F2F2F5"/>
    <rect y="${half}" width="${W}" height="${half}" fill="${primary}"/>
    <text x="80" y="140" font-family="${FAMILY}" font-size="40" font-weight="700" fill="#8A8A99" letter-spacing="4">${esc((a.visual.beforeLabel || "BEFORE").toUpperCase())}</text>
    ${lines(a.visual.before || a.hook, 80, 240, 64, 78, 26, 4, ink, 700)}
    <text x="80" y="${half + 140}" font-family="${FAMILY}" font-size="40" font-weight="700" fill="#FFFFFF" fill-opacity="0.75" letter-spacing="4">${esc((a.visual.afterLabel || `WITH ${a.brandName}`).toUpperCase().slice(0, 32))}</text>
    ${lines(a.visual.after || a.headline, 80, half + 240, 64, 78, 26, 4, "#FFFFFF", 700)}`);
}

/** Looks like a phone notes app: a title and a short list. */
function notes(a: AdArt, ink: string) {
  const { width: W, height: H } = AD_SIZE;
  const items = (a.visual.items || "").split("\n").map((s) => s.replace(/^[-*•\d.\s]+/, "").trim()).filter(Boolean).slice(0, 6);
  let y = 420;
  const list = items
    .map((item) => {
      const wrapped = wrapText(item, 30, 2);
      const out = `<circle cx="104" cy="${y - 16}" r="9" fill="${ink}"/>` + wrapped.map((l, i) => `<text x="136" y="${y + i * 58}" font-family="${FAMILY}" font-size="48" fill="${ink}">${esc(l)}</text>`).join("");
      y += wrapped.length * 58 + 36;
      return out;
    })
    .join("");
  return svgPng(`
    <rect width="${W}" height="${H}" fill="#FFFBEA"/>
    <rect width="${W}" height="130" fill="#F7E9A8"/>
    <text x="70" y="85" font-family="${FAMILY}" font-size="40" fill="#B08900">‹ Notes</text>
    <text x="${W - 70}" y="85" font-family="${FAMILY}" font-size="40" fill="#B08900" text-anchor="end">Done</text>
    ${lines(a.visual.title || a.hook, 80, 250, 64, 74, 26, 2, ink, 800)}
    ${list}
    ${lines(a.headline, 80, H - 110, 40, 48, 40, 2, "#7A7154", 600)}`);
}

/** A plain social post from the brand's own account. It is clearly the brand speaking, not a customer. */
function post(a: AdArt, primary: string, ink: string) {
  const { width: W, height: H } = AD_SIZE;
  const handle = `@${a.brandName.toLowerCase().replace(/[^a-z0-9]+/g, "")}`.slice(0, 24);
  const text = a.visual.text || a.hook;
  const size = text.length < 90 ? 64 : text.length < 160 ? 54 : 46;
  return svgPng(`
    <rect width="${W}" height="${H}" fill="${primary}"/>
    <rect x="60" y="260" width="${W - 120}" height="${H - 520}" rx="36" fill="#FFFFFF"/>
    <circle cx="160" cy="370" r="54" fill="${ink}"/>
    <text x="160" y="388" font-family="${FAMILY}" font-size="48" font-weight="800" fill="#FFFFFF" text-anchor="middle">${esc(a.brandName.charAt(0).toUpperCase())}</text>
    <text x="240" y="360" font-family="${FAMILY}" font-size="40" font-weight="700" fill="${ink}">${esc(a.brandName.slice(0, 28))}</text>
    <text x="240" y="408" font-family="${FAMILY}" font-size="34" fill="#7A7A8C">${esc(handle)}</text>
    ${lines(text, 120, 520, size, Math.round(size * 1.3), Math.floor(34 * (64 / size)), 8, ink, 500)}
    ${lines(a.headline, W / 2, H - 140, 44, 54, 34, 2, "#FFFFFF", 700, "middle")}`);
}

/** Classic two-line meme: big outlined text at the top and bottom, over a picture or the brand color. */
async function meme(a: AdArt, primary: string, ink: string) {
  const { width: W, height: H } = AD_SIZE;
  const caption = (text: string, top: number, fromBottom: boolean) => {
    const wrapped = wrapText(text.toUpperCase(), 20, 3);
    const start = fromBottom ? H - 90 - (wrapped.length - 1) * 92 : top;
    return wrapped
      .map((l, i) => `<text x="${W / 2}" y="${start + i * 92}" font-family="Impact, Anton, ${FAMILY}" font-size="84" font-weight="900" fill="#FFFFFF" stroke="#000000" stroke-width="7" paint-order="stroke" text-anchor="middle">${esc(l)}</text>`)
      .join("");
  };
  const overlay = `${caption(a.visual.top || a.hook, 140, false)}${caption(a.visual.bottom || a.headline, 0, true)}`;
  if (a.background) {
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${overlay}</svg>`);
    return sharp(a.background).resize(W, H, { fit: "cover" }).composite([{ input: svg }]).png().toBuffer();
  }
  return svgPng(`<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${primary}"/><stop offset="1" stop-color="${ink}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>${overlay}`);
}

export async function renderStaticAd(a: AdArt): Promise<Buffer> {
  const png = await drawStaticAd(a);
  if (!a.aiLabel) return png;
  const { width, height } = await sharp(png).metadata();
  const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${badgeSvg(width!, height!, "AI-generated")}</svg>`);
  return sharp(png).composite([{ input: label }]).png().toBuffer();
}

/** The 9:16 version for Reels, Stories, TikTok and Shorts: the 4:5 ad centered on the brand's dark color. */
export async function storyVersion(feedPng: Buffer, ink = "#0B0B0C") {
  const bg = /^#[0-9a-f]{6}$/i.test(ink) ? ink : "#0B0B0C";
  const ad = await sharp(feedPng).resize(1080, 1350, { fit: "cover" }).png().toBuffer();
  return sharp({ create: { width: 1080, height: 1920, channels: 3, background: bg } }).composite([{ input: ad, top: 285, left: 0 }]).png().toBuffer();
}

async function drawStaticAd(a: AdArt): Promise<Buffer> {
  const primary = color(a.primary, "#3A2BE0");
  const ink = color(a.ink, "#14123F");
  switch (a.template) {
    case "split":
      return split(a, primary, ink);
    case "notes":
      return notes(a, ink);
    case "post":
      return post(a, primary, ink);
    case "meme":
      return meme(a, primary, ink);
    default:
      return renderCreative({ ...AD_SIZE, heading: a.hook, body: a.visual.sub || "", footer: a.headline, primaryColor: primary, inkColor: ink, background: a.background, showLogo: Boolean(a.showLogo), style: a.style });
  }
}
