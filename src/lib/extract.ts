// Reads text from uploaded documents so agents can really use them.
const MAX_TEXT = 500_000;

export const ALLOWED_FILE_TYPES: Record<string, { mime: string; kind: "text" | "pdf" | "docx" | "image" | "video" | "audio" }> = {
  txt: { mime: "text/plain", kind: "text" },
  md: { mime: "text/markdown", kind: "text" },
  csv: { mime: "text/csv", kind: "text" },
  pdf: { mime: "application/pdf", kind: "pdf" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind: "docx" },
  png: { mime: "image/png", kind: "image" },
  jpg: { mime: "image/jpeg", kind: "image" },
  jpeg: { mime: "image/jpeg", kind: "image" },
  webp: { mime: "image/webp", kind: "image" },
  mp4: { mime: "video/mp4", kind: "video" },
  webm: { mime: "video/webm", kind: "video" },
  mov: { mime: "video/quicktime", kind: "video" },
  mp3: { mime: "audio/mpeg", kind: "audio" },
  wav: { mime: "audio/wav", kind: "audio" },
  m4a: { mime: "audio/mp4", kind: "audio" },
};

export function fileExtension(name: string) {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

/** Checks the file's first bytes so a renamed file cannot pretend to be another type. */
export function contentMatchesType(ext: string, data: Buffer): boolean {
  const head = data.subarray(0, 12);
  const ascii = head.toString("latin1");
  switch (ext) {
    case "pdf":
      return ascii.startsWith("%PDF");
    case "png":
      return head[0] === 0x89 && ascii.slice(1, 4) === "PNG";
    case "jpg":
    case "jpeg":
      return head[0] === 0xff && head[1] === 0xd8;
    case "webp":
      return ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP";
    case "docx":
      return head[0] === 0x50 && head[1] === 0x4b;
    case "wav":
      return ascii.startsWith("RIFF");
    case "webm":
      return head[0] === 0x1a && head[1] === 0x45;
    case "mp4":
    case "mov":
    case "m4a":
      return ascii.slice(4, 8) === "ftyp" || ascii.slice(4, 8) === "moov" || ascii.slice(4, 8) === "mdat" || ascii.slice(4, 8) === "wide";
    case "mp3":
      return ascii.startsWith("ID3") || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
    case "txt":
    case "md":
    case "csv":
      return !data.subarray(0, 8000).includes(0);
    default:
      return false;
  }
}

export type Extraction = { status: "extracted" | "not_applicable" | "failed"; text: string; error?: string };

export async function extractText(ext: string, data: Buffer): Promise<Extraction> {
  const kind = ALLOWED_FILE_TYPES[ext]?.kind;
  try {
    if (kind === "text") return { status: "extracted", text: data.toString("utf8").slice(0, MAX_TEXT) };
    if (kind === "pdf") {
      const { extractText: readPdf, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(data));
      const { text } = await readPdf(pdf, { mergePages: true });
      const clean = (Array.isArray(text) ? text.join("\n") : text).trim();
      if (!clean) return { status: "failed", text: "", error: "No readable text found. This PDF may be a scan." };
      return { status: "extracted", text: clean.slice(0, MAX_TEXT) };
    }
    if (kind === "docx") {
      const mammoth = await import("mammoth");
      const { value } = await mammoth.extractRawText({ buffer: data });
      if (!value.trim()) return { status: "failed", text: "", error: "No readable text found in this document." };
      return { status: "extracted", text: value.trim().slice(0, MAX_TEXT) };
    }
    return { status: "not_applicable", text: "" };
  } catch (err) {
    return { status: "failed", text: "", error: err instanceof Error ? err.message.slice(0, 200) : "Could not read this file." };
  }
}
