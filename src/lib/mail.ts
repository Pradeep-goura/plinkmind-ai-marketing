// Sends email through the SMTP account in the server's settings. Gmail unless SMTP_HOST says otherwise.
import nodemailer from "nodemailer";
import { ApiError } from "./api-error";
import { captureError } from "./errors";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

function settings() {
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD?.trim();
  if (!user || !password) return null;
  const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT?.trim()) || 465;
  // Google shows an app password in groups of four letters; the spaces are not part of it.
  return { user, pass: host === "smtp.gmail.com" ? password.replace(/\s/g, "") : password, host, port, from: process.env.MAIL_FROM?.trim() || user };
}

export const mailReady = () => settings() !== null;

/** Logs in to the mail server, so a wrong setting is noticed before anything is promised. Returns the sender. */
export async function openMail(): Promise<(mail: { to: string; subject: string; text: string }) => Promise<void>> {
  const s = settings();
  if (!s) throw new ApiError(503, "This site cannot send email yet. Ask the person who runs it for help.", "MAIL_NOT_SET_UP");
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.port === 465,
    // The password is never sent in the clear. Only a mail server on this same computer may go without encryption.
    requireTLS: s.port !== 465 && !LOOPBACK.has(s.host),
    auth: { user: s.user, pass: s.pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  try {
    await transport.verify();
  } catch (err) {
    captureError(err, "mail");
    throw new ApiError(503, "The email could not be sent right now. Try again later, or ask the person who runs this site.", "MAIL_FAILED");
  }
  return async (mail) => {
    await transport.sendMail({ from: { name: "Plinkmind AI Marketing", address: s.from }, ...mail });
  };
}
