// WhatsApp Cloud API (Meta's official WhatsApp Business Platform): send to the owner, and read what they send.
// Only the owner's number is talked to. Everything sent and received is kept in wa_messages.
import { createHmac, timingSafeEqual } from "node:crypto";
import { getDb, schema } from "@/db";
import { getStorage } from "@/lib/storage";
import { getWhatsAppConfig, type WhatsAppConfig } from "@/lib/settings";
import { eq } from "drizzle-orm";
import { currentWorkspace } from "@/workspace/context";

export class WhatsAppError extends Error {
  constructor(message: string, public code?: number) {
    super(message);
  }
}

/** Meta's code for "the 24-hour window is closed, use a template". */
const WINDOW_CLOSED = 131047;

async function call<T>(cfg: WhatsAppConfig, path: string, body: unknown, form?: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.graphUrl}/${cfg.apiVersion}/${path}`, {
      method: "POST",
      headers: form ? { authorization: `Bearer ${cfg.token}` } : { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
      body: form ?? JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    throw new WhatsAppError("Could not reach WhatsApp.");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_data?: { details?: string } } } & T;
  if (!res.ok) {
    const e = json.error ?? {};
    if (e.code === 190 || res.status === 401) throw new WhatsAppError("WhatsApp rejected the access token. Create a new one and save it in Settings.", e.code);
    throw new WhatsAppError(`WhatsApp: ${e.error_data?.details || e.message || `error ${res.status}`}`, e.code);
  }
  return json;
}

async function record(direction: "out" | "in", kind: string, body: string, extra: { waId?: string; status?: string; error?: string } = {}) {
  const db = await getDb();
  const [row] = await db.insert(schema.waMessages).values({ direction, kind, body: body.slice(0, 4000), waId: extra.waId ?? null, status: extra.status ?? "sent", error: extra.error ?? null }).returning();
  return row;
}

type Payload = Record<string, unknown>;

/**
 * Sends one message to the owner. When WhatsApp's 24-hour window has closed, a saved template
 * (if one is set) asks the owner to reply, and the message is kept to resend once they do.
 */
async function send(kind: string, summary: string, payload: Payload) {
  const cfg = await getWhatsAppConfig();
  if (cfg.problem) {
    await record("out", kind, summary, { status: "not_sent", error: cfg.problem });
    return { sent: false, reason: cfg.problem };
  }
  try {
    const res = await call<{ messages?: { id: string }[] }>(cfg, `${cfg.phoneNumberId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to: cfg.ownerPhone, ...payload });
    await record("out", kind, summary, { waId: res.messages?.[0]?.id });
    return { sent: true as const };
  } catch (err) {
    const e = err as WhatsAppError;
    if (e.code === WINDOW_CLOSED) {
      await record("out", kind, summary, { status: "waiting_for_reply", error: "WhatsApp's 24-hour window is closed. It is sent again when you next message the bot." });
      if (cfg.templateName) {
        await call(cfg, `${cfg.phoneNumberId}/messages`, { messaging_product: "whatsapp", to: cfg.ownerPhone, type: "template", template: { name: cfg.templateName, language: { code: cfg.templateLang } } }).catch(() => {});
      }
      return { sent: false, reason: "window_closed" };
    }
    await record("out", kind, summary, { status: "failed", error: e.message });
    return { sent: false, reason: e.message };
  }
}

export const sendText = (text: string) => send("text", text, { type: "text", text: { body: text.slice(0, 4096), preview_url: true } });

/** Up to three tap-to-answer buttons. Each id comes back in the webhook when tapped. */
export function sendButtons(text: string, buttons: { id: string; title: string }[]) {
  return send("buttons", `${text}\n[${buttons.map((b) => b.title).join(" | ")}]`, {
    type: "interactive",
    interactive: { type: "button", body: { text: text.slice(0, 1024) }, action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) } },
  });
}

/** Uploads a file to WhatsApp and sends it, so no public link is needed. */
export async function sendFile(resourceId: string, caption: string) {
  const cfg = await getWhatsAppConfig();
  if (cfg.problem) return send("file", caption, {});
  const db = await getDb();
  const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, resourceId));
  if (!file?.storageKey || !file.mimeType) return { sent: false, reason: "file missing" };
  const kind = file.mimeType.startsWith("image/") ? "image" : file.mimeType.startsWith("video/") ? "video" : "document";
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", file.mimeType);
  const data = await getStorage().read(file.storageKey);
  form.set("file", new Blob([new Uint8Array(data)], { type: file.mimeType }), file.title.replace(/[^\w.-]+/g, "-").slice(0, 60) + (kind === "video" ? ".mp4" : kind === "image" ? ".png" : ""));
  let mediaId: string;
  try {
    mediaId = (await call<{ id: string }>(cfg, `${cfg.phoneNumberId}/media`, null, form)).id;
  } catch (err) {
    await record("out", kind, caption, { status: "failed", error: (err as Error).message });
    return { sent: false, reason: (err as Error).message };
  }
  return send(kind, `[${kind}] ${caption}`, { type: kind, [kind]: { id: mediaId, ...(kind === "document" ? { filename: file.title } : {}), caption: caption.slice(0, 1024) } });
}

/** Resends messages that waited for the 24-hour window, now that the owner has written. */
export async function resendWaiting() {
  const db = await getDb();
  const waiting = await db.select().from(schema.waMessages).where(eq(schema.waMessages.status, "waiting_for_reply"));
  for (const m of waiting.slice(-5)) {
    await db.update(schema.waMessages).set({ status: "resent" }).where(eq(schema.waMessages.id, m.id));
    if (m.kind === "text" || m.kind === "buttons") await sendText(m.body);
  }
}

/** Checks that a webhook call really came from Meta: an HMAC of the raw body with the app secret. */
export function validSignature(rawBody: string, header: string | null, appSecret: string | null) {
  if (!header || !appSecret || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Meta keeps retrying a message for up to 7 days. Anything older, or from the future, is somebody replaying an old call. */
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const CLOCK_MS = 10 * 60 * 1000;

/** The signature covers Meta's own timestamp, so it cannot be changed. A repeat within the 7 days is caught by its id. */
export function isFresh(timestamp: unknown, now = Date.now()) {
  if (timestamp === undefined || timestamp === null) return true;
  const at = Number(timestamp) * 1000;
  return Number.isFinite(at) && now - at <= MAX_AGE_MS && at - now <= CLOCK_MS;
}

export type Inbound =
  | { from: string; id: string; type: "text"; text: string }
  | { from: string; id: string; type: "button"; buttonId: string; title: string }
  | { from: string; id: string; type: "media"; mediaId: string; mimeType: string; caption: string; fileName?: string };

/** Pulls the owner's messages out of a webhook body. Delivery receipts are ignored. */
export function parseInbound(body: unknown): Inbound[] {
  const out: Inbound[] = [];
  const entries = (body as { entry?: { changes?: { value?: { messages?: any[] } }[] }[] })?.entry ?? [];
  for (const e of entries) {
    for (const c of e.changes ?? []) {
      for (const m of c.value?.messages ?? []) {
        if (!m?.from || !m?.id || !isFresh(m.timestamp)) continue;
        if (m.type === "text") out.push({ from: m.from, id: m.id, type: "text", text: String(m.text?.body ?? "") });
        else if (m.type === "interactive" && m.interactive?.button_reply) out.push({ from: m.from, id: m.id, type: "button", buttonId: m.interactive.button_reply.id, title: m.interactive.button_reply.title ?? "" });
        else if (m.type === "button") out.push({ from: m.from, id: m.id, type: "text", text: String(m.button?.text ?? "") });
        else if (["image", "video", "document", "audio"].includes(m.type) && m[m.type]?.id) {
          const media = m[m.type];
          out.push({ from: m.from, id: m.id, type: "media", mediaId: media.id, mimeType: media.mime_type ?? "application/octet-stream", caption: media.caption ?? "", fileName: media.filename });
        }
      }
    }
  }
  return out;
}

/**
 * The messages of a webhook body, grouped by the business phone number id they were sent to
 * (`value.metadata.phone_number_id`). Numbers with only delivery receipts are listed with no messages.
 * Changes without a number are grouped under "".
 */
export function inboundByNumber(body: unknown): Map<string, Inbound[]> {
  const out = new Map<string, Inbound[]>();
  const entries = (body as { entry?: { changes?: { value?: { metadata?: { phone_number_id?: unknown } } }[] }[] })?.entry ?? [];
  for (const e of Array.isArray(entries) ? entries : []) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      const raw = c?.value?.metadata?.phone_number_id;
      const number = typeof raw === "string" || typeof raw === "number" ? String(raw) : "";
      const list = out.get(number) ?? [];
      list.push(...parseInbound({ entry: [{ changes: [c] }] }));
      out.set(number, list);
    }
  }
  return out;
}

/** Downloads a file the owner sent: WhatsApp gives a short-lived link that needs the token. */
export async function downloadMedia(mediaId: string): Promise<{ data: Buffer; mimeType: string }> {
  const cfg = await getWhatsAppConfig();
  const meta = await fetch(`${cfg.graphUrl}/${cfg.apiVersion}/${mediaId}`, { headers: { authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(30000) });
  if (!meta.ok) throw new WhatsAppError(`Could not find the file on WhatsApp (${meta.status}).`);
  const info = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
  if (!info.url) throw new WhatsAppError("WhatsApp gave no link for the file.");
  if ((info.file_size ?? 0) > 100 * 1024 * 1024) throw new WhatsAppError("The file is larger than 100 MB.");
  const file = await fetch(info.url, { headers: { authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(180000) });
  if (!file.ok) throw new WhatsAppError(`Could not download the file from WhatsApp (${file.status}).`);
  return { data: Buffer.from(await file.arrayBuffer()), mimeType: info.mime_type ?? "application/octet-stream" };
}

export const recordInbound = (kind: string, body: string, waId: string) => record("in", kind, body, { waId, status: "received" });

export async function testWhatsApp() {
  const r = await sendText(currentWorkspace().owner ? "Plinkmind CMO is connected. Send me a goal, for example: grow Plinkmind's reach on Instagram this week." : "Your AI CMO is connected. Send me a goal, for example: grow our reach on Instagram this week.");
  if (!r.sent) throw new WhatsAppError(r.reason === "window_closed" ? "WhatsApp only lets the bot write first after you message it. Send any message to the bot's number, then test again." : String(r.reason));
  return { ok: true };
}
