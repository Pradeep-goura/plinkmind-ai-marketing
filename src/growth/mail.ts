// Sends outreach from the owner's own mailbox (SMTP) and reads replies and bounces from it (IMAP).
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { getDb, schema } from "@/db";
import { getSetting, setSetting } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { getMailConfig, getVoice } from "./config";

export class MailError extends Error {}

export const UNSUBSCRIBE_LINE = "If you'd rather not hear from me, just reply \"unsubscribe\" and I won't write again.";

/** The body as it goes out: message, the owner's footer, and a plain way to opt out. */
export async function finalBody(body: string) {
  const v = await getVoice();
  return [body.trim(), v.emailFooter.trim() || v.senderName.trim(), UNSUBSCRIBE_LINE].filter(Boolean).join("\n\n");
}

export async function sendEmail(opts: { to: string; subject: string; body: string; attachmentId?: string | null; inReplyTo?: string | null; references?: string[] }) {
  const cfg = await getMailConfig();
  if (cfg.problem) throw new MailError(cfg.problem);
  const domain = cfg.fromEmail.split("@")[1] || "localhost";
  const messageId = `<${randomUUID()}@${domain}>`;
  const attachments: { filename: string; content: Buffer; contentType?: string }[] = [];
  if (opts.attachmentId) {
    const db = await getDb();
    const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, opts.attachmentId));
    if (file?.storageKey) attachments.push({ filename: file.originalName || `${file.title}.pdf`, content: await getStorage().read(file.storageKey), contentType: file.mimeType ?? undefined });
  }
  const transport = nodemailer.createTransport({ host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.secure, auth: { user: cfg.user, pass: cfg.password! }, connectionTimeout: 30000, greetingTimeout: 30000 });
  try {
    await transport.sendMail({
      from: cfg.fromName ? { name: cfg.fromName, address: cfg.fromEmail } : cfg.fromEmail,
      to: opts.to,
      subject: opts.subject,
      text: opts.body,
      messageId,
      ...(opts.inReplyTo ? { inReplyTo: opts.inReplyTo, references: [...(opts.references ?? []), opts.inReplyTo].join(" ") } : {}),
      attachments,
    });
  } catch (err) {
    const e = err as { code?: string; responseCode?: number; message?: string };
    if (e.code === "EAUTH" || e.responseCode === 535) throw new MailError("The mail server rejected the login. For Gmail, use an app password, not your normal password.");
    if (e.responseCode && e.responseCode >= 500) throw new MailError(`The mail server refused the email: ${e.message?.slice(0, 200)}`);
    throw new MailError(`Could not send the email: ${e.message?.slice(0, 200) ?? "unknown error"}`);
  } finally {
    transport.close();
  }
  return { messageId };
}

export type InboundMail = { from: string; subject: string; text: string; messageId: string | null; inReplyTo: string | null; references: string[]; date: Date; bounceFor: string | null };

/** A bounce (delivery failure) names the address that failed. Returns it, or null for a normal email. */
export function bouncedAddress(from: string, subject: string, text: string): string | null {
  const looksLikeBounce = /mailer-daemon|postmaster/i.test(from) || /undeliver|delivery status notification|delivery has failed|returned mail|failure notice|address not found/i.test(subject);
  if (!looksLikeBounce) return null;
  const m = /(?:final-recipient|original-recipient):\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/i.exec(text) ?? /(?:to|address)\s*<?([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})>?\s*(?:couldn't|could not|wasn't|was not|does not)/i.exec(text) ?? /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i.exec(text);
  return m ? m[1].toLowerCase() : null;
}

/**
 * New messages in the inbox since the last check. Read-only: messages are not marked or moved.
 * The first check only remembers where the inbox is, so old mail is never treated as new.
 */
export async function readNewMail(): Promise<InboundMail[]> {
  const cfg = await getMailConfig();
  if (cfg.problem) throw new MailError(cfg.problem);
  if (!cfg.imap.host) throw new MailError("Add the IMAP server of your mail provider to read replies.");
  const { ImapFlow } = await import("imapflow");
  const { simpleParser } = await import("mailparser");
  const client = new ImapFlow({ host: cfg.imap.host, port: cfg.imap.port, secure: cfg.imap.secure, auth: { user: cfg.user, pass: cfg.password! }, logger: false });
  const state = await getSetting<{ uidValidity?: string; lastUid?: number }>("growth.imap", {});
  const out: InboundMail[] = [];
  try {
    await client.connect();
    const box = await client.mailboxOpen("INBOX", { readOnly: true });
    const validity = String(box.uidValidity);
    const next = Number(box.uidNext ?? 1);
    if (state.uidValidity !== validity || !state.lastUid) {
      await setSetting("growth.imap", { uidValidity: validity, lastUid: next - 1 });
      return [];
    }
    let last = state.lastUid;
    if (next - 1 > last) {
      for await (const msg of client.fetch(`${last + 1}:*`, { uid: true, source: true }, { uid: true })) {
        if (!msg.source || msg.uid <= last) continue;
        const p = await simpleParser(msg.source);
        const from = p.from?.value?.[0]?.address?.toLowerCase() ?? "";
        const text = (p.text ?? "").slice(0, 20000);
        const refs = Array.isArray(p.references) ? p.references : p.references ? [p.references] : [];
        out.push({ from, subject: p.subject ?? "", text, messageId: p.messageId ?? null, inReplyTo: p.inReplyTo ?? null, references: refs, date: p.date ?? new Date(), bounceFor: bouncedAddress(from, p.subject ?? "", text) });
        last = Math.max(last, msg.uid);
      }
      await setSetting("growth.imap", { uidValidity: validity, lastUid: last });
    }
  } catch (err) {
    if (err instanceof MailError) throw err;
    const e = err as { authenticationFailed?: boolean; message?: string };
    if (e.authenticationFailed) throw new MailError("The mail server rejected the login for reading replies. For Gmail, use an app password and turn on IMAP.");
    throw new MailError(`Could not read the inbox: ${e.message?.slice(0, 200) ?? "unknown error"}`);
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}

/** Strips the quoted earlier messages from a reply, so the agents read only what is new. */
export function newPart(text: string) {
  const lines = text.split(/\r?\n/);
  const cut = lines.findIndex((l) => /^>/.test(l) || /^On .+wrote:$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l));
  return (cut > 0 ? lines.slice(0, cut) : lines).join("\n").trim();
}
