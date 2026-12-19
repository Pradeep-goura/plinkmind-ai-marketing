// Captions that follow the voice-over. We wrote the words, so nothing has to be recognised from the sound:
// each group of words gets a share of the line's length that matches how long it takes to say.
import sharp from "sharp";

export type Caption = { start: number; end: number; text: string };

const MAX_CHARS = 26;
const MAX_WORDS = 5;

/** Splits a line into short groups of words, ending a group at punctuation. */
export function captionChunks(text: string): string[] {
  const chunks: string[] = [];
  let words: string[] = [];
  const flush = () => { if (words.length) chunks.push(words.join(" ")); words = []; };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    // A lone dash or mark belongs to the group before it.
    if (!/[\p{L}\p{N}]/u.test(word)) { if (words.length) words.push(word); else if (chunks.length) chunks[chunks.length - 1] += ` ${word}`; continue; }
    if (words.length && (words.length >= MAX_WORDS || [...words, word].join(" ").length > MAX_CHARS)) flush();
    words.push(word);
    if (/[।.!?,;:…]["'”’)]*$/.test(word)) flush();
  }
  flush();
  return chunks;
}

export function timeChunks(chunks: string[], weights: number[], seconds: number): Caption[] {
  const total = chunks.reduce((n, _, i) => n + Math.max(1, weights[i] ?? 1), 0);
  let at = 0;
  return chunks.map((text, i) => {
    const start = at;
    at += (Math.max(1, weights[i] ?? 1) / total) * seconds;
    return { start, end: i === chunks.length - 1 ? seconds : at, text };
  });
}

const stamp = (seconds: number) => {
  const ms = Math.round(seconds * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};
export const captionsToSrt = (captions: Caption[]) => captions.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join("\n");

const escapeXml = (t: string) => t.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
// Nirmala UI is the Hindi font in Windows, Noto Sans Devanagari the one on Linux.
const FAMILY = "Inter, Helvetica, Arial, Nirmala UI, Noto Sans Devanagari, DejaVu Sans, sans-serif";

export const captionStripHeight = (width: number, height: number) => 2 * Math.round(Math.min(width, height) * 0.075);

/** One see-through strip as wide as the video, with the words on a dark label in the middle. */
export async function captionStrip(text: string, width: number, height: number): Promise<Buffer> {
  const h = captionStripHeight(width, height);
  const clear = sharp({ create: { width, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  if (!text) return clear.png().toBuffer();
  const size = Math.round(Math.min(width, height) * 0.058);
  const words = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width * 2}" height="${h}"><text x="${width}" y="${h * 0.63}" text-anchor="middle" font-family="${FAMILY}" font-size="${size}" font-weight="700" fill="#FFFFFF">${escapeXml(text)}</text></svg>`)).png().toBuffer();
  // The real drawn width decides the label's size, and very long words are made smaller to fit.
  const cut = await sharp(words).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 }).toBuffer({ resolveWithObject: true });
  const room = Math.round(width * 0.84);
  const pad = Math.round(size * 0.55);
  const w = Math.min(cut.info.width, room);
  const label = `<svg xmlns="http://www.w3.org/2000/svg" width="${w + pad * 2}" height="${h}"><rect width="${w + pad * 2}" height="${h}" rx="${Math.round(size * 0.35)}" fill="#000000" fill-opacity="0.68"/></svg>`;
  const left = Math.round((width - w) / 2);
  const ink = cut.info.width > room ? await sharp(cut.data).resize({ width: room }).toBuffer({ resolveWithObject: true }) : cut;
  return clear.composite([{ input: Buffer.from(label), left: left - pad, top: 0 }, { input: ink.data, left, top: Math.max(0, Math.round((h - ink.info.height) / 2)) }]).png().toBuffer();
}
