import { MAX_STRATEGY } from "@/cmo/strategy";
import { ApiError, route } from "@/lib/api";
import { extractText } from "@/lib/extract";
import { rateLimit } from "@/lib/rate-limit";
import { validateUpload } from "@/services/resources";

const MAX_BYTES = 10 * 1024 * 1024;

/** Reads the text of a strategy document for the form. Nothing is saved until the owner has seen it and saves. */
export const POST = route(async (req) => {
  rateLimit("strategy-file", 20, 60000);
  const tooBig = () => new ApiError(400, "Choose a file of up to 10 MB.", "FILE_TOO_LARGE");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES + 1024 * 1024) throw tooBig();
  const file = (await req.formData()).get("file");
  if (!(file instanceof File)) throw new ApiError(400, "Choose a file.", "VALIDATION");
  if (file.size > MAX_BYTES) throw tooBig();
  const data = Buffer.from(await file.arrayBuffer());
  const { ext } = validateUpload(file.name, data);
  if (!["pdf", "docx", "txt", "md"].includes(ext)) throw new ApiError(400, "Choose a PDF, Word (DOCX), TXT or MD file.", "UNSUPPORTED_FILE");
  const { status, text, error } = await extractText(ext, data);
  const clean = text.trim();
  if (status !== "extracted" || !clean) throw new ApiError(400, error ?? "This file has no readable text.", "NO_TEXT");
  return { text: clean.slice(0, MAX_STRATEGY), cut: clean.length > MAX_STRATEGY };
});
