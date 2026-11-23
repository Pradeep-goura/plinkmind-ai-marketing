// A ready-to-post pack: every approved ad as files, in feed and vertical sizes, with its caption.
import JSZip from "jszip";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ApiError } from "@/lib/api";
import { getStorage } from "@/lib/storage";
import { getProject } from "./generate";
import { storyVersion } from "./templates";

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "ad";
const csvCell = (v: string) => `"${v.replace(/"/g, '""')}"`;
const ctaLabel = (c: string) => c.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase());

export async function buildExportPack(projectId: string, adIds?: string[]) {
  const p = await getProject(projectId);
  const db = await getDb();
  const where = adIds?.length
    ? and(eq(schema.ads.projectId, p.id), inArray(schema.ads.id, adIds))
    : and(eq(schema.ads.projectId, p.id), inArray(schema.ads.status, ["approved", "launched", "paused"]));
  const ads = (await db.select().from(schema.ads).where(where).orderBy(asc(schema.ads.createdAt))).filter((a) => a.resourceId);
  if (!ads.length) throw new ApiError(400, "No approved ads with a finished image or video. Approve some ads first.", "NOTHING_TO_EXPORT");
  const storage = getStorage();
  const zip = new JSZip();
  const rows = [["file", "format", "headline", "post text", "button", "link", "ai generated"].map(csvCell).join(",")];
  const notes: string[] = [`${p.name}: ${ads.length} ad(s), exported ${new Date().toISOString().slice(0, 10)}`, ""];
  for (const [i, ad] of ads.entries()) {
    const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, ad.resourceId!));
    if (!file?.storageKey) continue;
    const base = `${String(i + 1).padStart(2, "0")}-${slug(ad.hook)}`;
    const data = await storage.read(file.storageKey);
    const files: string[] = [];
    if (file.mimeType?.startsWith("video/")) {
      zip.file(`${base}/vertical-9x16.mp4`, data);
      files.push(`${base}/vertical-9x16.mp4`);
    } else {
      zip.file(`${base}/feed-4x5.png`, data);
      zip.file(`${base}/vertical-9x16.png`, await storyVersion(data, p.brand?.palette.ink));
      files.push(`${base}/feed-4x5.png`, `${base}/vertical-9x16.png`);
    }
    const ai = Boolean(ad.creatorId);
    zip.file(`${base}/caption.txt`, `${ad.primaryText}\n\nHeadline: ${ad.headline}\nButton: ${ctaLabel(ad.cta)}\nLink: ${p.brand?.url ?? p.url}\n`);
    rows.push([files.join(" + "), ad.format, ad.headline, ad.primaryText, ctaLabel(ad.cta), p.brand?.url ?? p.url, ai ? "yes" : "no"].map(csvCell).join(","));
    notes.push(`${base}: ${ad.hook}${ai ? " (shows an AI creator: keep the AI-generated label, and turn on the platform's AI label when posting)" : ""}`);
  }
  zip.file("captions.csv", rows.join("\n"));
  zip.file("README.txt", `${notes.join("\n")}\n\nFeed files are 1080x1350 for Instagram and Facebook feeds. Vertical files are 1080x1920 for Reels, Stories, TikTok and YouTube Shorts.\n`);
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { buffer, fileName: `${slug(p.name)}-ads.zip`, count: ads.length };
}
