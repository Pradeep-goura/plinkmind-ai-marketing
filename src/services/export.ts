// Creates real downloadable files from content and campaigns.
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { marked } from "marked";
import { currentWorkspace } from "@/workspace/context";

export function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function markdownToHtml(title: string, body: string) {
  // Raw HTML is escaped so that generated text cannot inject scripts into exported pages.
  const inner = marked.parse(body, { async: false, renderer: Object.assign(new marked.Renderer(), { html: ({ text }: { text: string }) => escapeHtml(text) }) }) as string;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:17px/1.6 system-ui,sans-serif;max-width:720px;margin:48px auto;padding:0 20px;color:#14123f}h1,h2,h3{line-height:1.2}</style>
</head><body><h1>${escapeHtml(title)}</h1>${inner}</body></html>`;
}

function inlineRuns(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part) => (part.startsWith("**") ? new TextRun({ text: part.slice(2, -2), bold: true }) : new TextRun(part)));
}

export async function markdownToDocx(title: string, body: string): Promise<Buffer> {
  const children: Paragraph[] = [new Paragraph({ text: title, heading: HeadingLevel.TITLE })];
  for (const raw of body.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const heading = /^(#{1,3})\s+(.*)/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)/.exec(line);
    if (heading) children.push(new Paragraph({ text: heading[2], heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][heading[1].length - 1] }));
    else if (bullet) children.push(new Paragraph({ children: inlineRuns(bullet[1]), bullet: { level: 0 } }));
    else children.push(new Paragraph({ children: inlineRuns(line) }));
  }
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

export function downloadResponse(data: BodyInit, type: string, filename: string) {
  const safe = filename.replace(/[^\w.-]+/g, "-").slice(0, 100);
  return new Response(data, { headers: { "content-type": type, "content-disposition": `attachment; filename="${safe}"`, "x-content-type-options": "nosniff" } });
}

type DeckInput = {
  name: string;
  objective: string;
  audience: string;
  market: string;
  channels: string[];
  kpis: string;
  startDate: string | null;
  endDate: string | null;
  items: { title: string; contentType: string; platform: string; approvalStatus: string; publicationStatus: string }[];
};

export async function campaignToPptx(c: DeckInput): Promise<Buffer> {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  const ink = "14123F";
  const title = deck.addSlide();
  title.background = { color: ink };
  title.addText(c.name, { x: 0.7, y: 2.4, w: 11.8, h: 1.5, fontSize: 40, bold: true, color: "FFFFFF" });
  // Only the owner's own decks carry the Plinkmind name; every other workspace's deck is its own.
  title.addText(currentWorkspace().owner ? "Plinkmind campaign plan" : "Campaign plan", { x: 0.7, y: 3.9, w: 11.8, h: 0.5, fontSize: 18, color: "C9C6F5" });

  const section = (heading: string, lines: string[]) => {
    const slide = deck.addSlide();
    slide.addText(heading, { x: 0.7, y: 0.5, w: 11.8, h: 0.8, fontSize: 30, bold: true, color: ink });
    slide.addText(lines.length ? lines.map((text) => ({ text, options: { bullet: true, breakLine: true } })) : "Not set yet", { x: 0.7, y: 1.5, w: 11.8, h: 5.2, fontSize: 18, color: "333355", valign: "top" });
  };
  section("Overview", [
    `Objective: ${c.objective || "Not set"}`,
    `Audience: ${c.audience || "Not set"}`,
    `Market: ${c.market || "Not set"}`,
    `Channels: ${c.channels.join(", ") || "Not set"}`,
    `Dates: ${c.startDate ?? "?"} to ${c.endDate ?? "?"}`,
  ]);
  section("KPIs", c.kpis.split("\n").filter(Boolean));
  section("Content assets", c.items.slice(0, 14).map((i) => `${i.title} (${i.platform || i.contentType}): ${i.approvalStatus}, ${i.publicationStatus}`));
  return (await deck.write({ outputType: "nodebuffer" })) as Buffer;
}
