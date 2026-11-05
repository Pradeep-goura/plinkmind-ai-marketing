import { z } from "zod";
import { RESOURCE_CATEGORIES } from "@/ai/agent-definitions";
import { ApiError, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { createFileResource, createTextResource, listResources, maxUploadBytes, TRUST_LEVELS } from "@/services/resources";

export const GET = route(async (req) => {
  const p = req.nextUrl.searchParams;
  return listResources({ q: p.get("q") ?? undefined, category: p.get("category") || undefined, trustLevel: p.get("trustLevel") || undefined, includeArchived: p.get("archived") === "1" });
});

const metaSchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(200),
  description: z.string().trim().max(1000).default(""),
  category: z.enum(RESOURCE_CATEGORIES),
  trustLevel: z.enum(TRUST_LEVELS),
  sourceUrl: z.string().url().optional().or(z.literal("")),
});

export const POST = route(async (req) => {
  rateLimit("upload", 60, 60000);
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    if (Number(req.headers.get("content-length") ?? 0) > maxUploadBytes() + 1024 * 1024) throw new ApiError(400, `This file is larger than the ${process.env.MAX_UPLOAD_MB || 100} MB limit.`, "FILE_TOO_LARGE");
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "Choose a file to upload.", "VALIDATION");
    const meta = metaSchema.parse({ title: String(form.get("title") || file.name), description: String(form.get("description") ?? ""), category: form.get("category"), trustLevel: form.get("trustLevel"), sourceUrl: String(form.get("sourceUrl") ?? "") });
    return createFileResource({ ...meta, sourceUrl: meta.sourceUrl || null, fileName: file.name, data: Buffer.from(await file.arrayBuffer()) });
  }
  const body = metaSchema.extend({ text: z.string().min(1, "Write some text.").max(500000), pinned: z.boolean().optional() }).parse(await req.json());
  return createTextResource({ ...body, sourceUrl: body.sourceUrl || null });
});
