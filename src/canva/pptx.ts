// Writes a post's pictures as a PowerPoint file with separate layers: photo, shade, text and logo.
// Canva opens such a file as a normal design, with text that can be edited.
import type { CreativeSource } from "@/db/schema";
import { creativeLayers } from "@/media/template-creative";

const inch = (px: number) => px / 96;
const points = (px: number) => px * 0.75;
const uri = (data: Buffer, type: "png" | "jpeg") => `image/${type};base64,${data.toString("base64")}`;

export type DesignPage = {
  width: number;
  height: number;
  /** What the picture was made from. Without it, the finished picture is one flat layer. */
  source: (Omit<CreativeSource, "backgroundId"> & { background: Buffer | null }) | null;
  flat: { data: Buffer; type: "png" | "jpeg" };
};

export async function designFile(title: string, pages: DesignPage[]): Promise<Buffer> {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  const { width, height } = pages[0];
  pptx.defineLayout({ name: "POST", width: inch(width), height: inch(height) });
  pptx.layout = "POST";
  pptx.title = title;
  const full = { x: 0, y: 0, w: inch(width), h: inch(height) };
  for (const page of pages) {
    const slide = pptx.addSlide();
    const s = page.source;
    if (!s) {
      slide.addImage({ data: uri(page.flat.data, page.flat.type), ...full });
      continue;
    }
    const l = await creativeLayers({ width, height, heading: s.heading, body: s.body, footer: s.footer, primaryColor: s.primary, inkColor: s.ink, showLogo: s.showLogo, background: s.background, style: s.style });
    if (l.photo) slide.addImage({ data: uri(l.photo, "jpeg"), altText: "Photo", ...full });
    slide.addImage({ data: uri(l.shade, "png"), altText: l.photo ? "Shade" : "Background", ...full });
    for (const t of l.texts) {
      slide.addText(t.text, { x: inch(t.x), y: inch(t.y), w: inch(t.w), h: inch(t.h), fontFace: t.font ?? "Inter", fontSize: points(t.size), lineSpacing: points(t.leading), bold: t.bold, color: (t.color ?? "#FFFFFF").slice(1), transparency: Math.round((1 - t.opacity) * 100), align: t.centred ? "center" : "left", valign: t.anchor, margin: 0, fit: "none", wrap: true });
    }
    if (l.logo) slide.addImage({ data: uri(l.logo.data, "png"), altText: "Logo", x: inch(l.logo.x), y: inch(l.logo.y), w: inch(l.logo.w), h: inch(l.logo.h) });
  }
  return (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
}
