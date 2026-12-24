// Asks the AI for one JSON object and checks it against a schema. Usage limits apply, because it goes through meteredChat.
import type { ZodType } from "zod";
import { LlmError, type ChatImage } from "@/ai/llm";
import { continueIfCutOff, COMPANY_RULES, meteredChat } from "@/ai/runner";
import { extractJson } from "@/ai/output";

export class AdsAiError extends Error {}

/** The chosen AI model only reads text. */
export class CannotSeeError extends AdsAiError {
  constructor(detail = "") {
    super(`The AI model could not look at the pictures. Choose a model that can see pictures in Settings, such as Google Gemini.${detail ? ` (${detail.slice(0, 160)})` : ""}`);
  }
}

export async function aiJson<T>(opts: { system: string; prompt: string; schema: ZodType<T>; purpose: string; temperature?: number; images?: ChatImage[] }): Promise<T> {
  const system = `${opts.system}\n\n${COMPANY_RULES.split("\n").slice(1).join("\n")}\n\nReturn only one JSON object, with no text around it.`;
  const req = { system, messages: [{ role: "user" as const, content: opts.prompt, ...(opts.images?.length ? { images: opts.images } : {}) }], temperature: opts.temperature ?? 0.7 };
  const meta = { purpose: opts.purpose };
  const first = await meteredChat(req, meta).catch((err) => {
    if (opts.images?.length && err instanceof LlmError && err.code === "BAD_REQUEST") throw new CannotSeeError(err.message);
    throw err;
  });
  const full = await continueIfCutOff(first, req, meta);
  let problem = "";
  try {
    const parsed = opts.schema.safeParse(extractJson(full.text));
    if (parsed.success) return parsed.data;
    problem = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  } catch (err) {
    problem = err instanceof Error ? err.message : "not JSON";
  }
  // One repair round that sends only the broken answer, which is cheaper than starting again.
  const repair = await meteredChat(
    { system, messages: [{ role: "user", content: `This JSON has problems (${problem}). Fix them and return only the corrected JSON object.\n\n${full.text.slice(0, 30000)}` }], temperature: 0 },
    { purpose: `${opts.purpose} repair` },
  );
  let parsed: ReturnType<typeof opts.schema.safeParse> | null = null;
  try {
    parsed = opts.schema.safeParse(extractJson(repair.text));
  } catch {
    /* not JSON at all; reported below */
  }
  if (!parsed?.success) {
    const after = parsed ? parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : "not JSON";
    // The details go into the activity log, so the next failure can be traced to the field that broke.
    throw new AdsAiError(`The AI's answer for ${opts.purpose} was not in the expected format, even after a repair attempt (${after || problem}). Try again, or use a stronger model in Settings.`);
  }
  return parsed.data;
}

/** Turns lists and odd values that models send into plain strings and string lists. */
export const asText = (v: unknown): string => (typeof v === "string" ? v : Array.isArray(v) ? v.map(asText).join(", ") : v == null ? "" : typeof v === "object" ? Object.values(v as object).map(asText).join(", ") : String(v));
export const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(asText).filter(Boolean) : typeof v === "string" && v.trim() ? v.split(/\n|;/).map((x) => x.replace(/^[-*•\s]+/, "").trim()).filter(Boolean) : []);
