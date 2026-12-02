// Settings for the growth team: the owner's voice and rules, the lead routines, and the mailbox used for outreach.
import { getSecret, getSetting } from "@/lib/settings";

/** How the owner sounds and what the agents may and may not do. Every writer agent reads this. */
export type VoiceProfile = {
  /** What the business sells, who it serves, and anything a new team member should know. */
  business: string;
  /** The offer to put in front of leads, in one or two sentences. */
  offer: string;
  prices: string;
  /** A few real replies, emails and posts by the owner, pasted as they are. */
  samples: string;
  neverSay: string;
  rules: string;
  /** Topics the agents must hand to the owner instead of answering: prices, discounts, deadlines, contracts. */
  askFirst: string;
  senderName: string;
  emailFooter: string;
};

export const EMPTY_VOICE: VoiceProfile = { business: "", offer: "", prices: "", samples: "", neverSay: "", rules: "", askFirst: "Prices, discounts, deadlines, contracts, partnerships and anything that commits money or time.", senderName: "", emailFooter: "" };

export async function getVoice(): Promise<VoiceProfile> {
  return { ...EMPTY_VOICE, ...(await getSetting<Partial<VoiceProfile>>("voice", {})) };
}

/** The voice and rules, written for an agent's instructions. Empty fields are left out. */
export function voiceBlock(v: VoiceProfile) {
  const parts = [
    v.business && `About the business (from the owner): ${v.business}`,
    v.offer && `The offer: ${v.offer}`,
    v.prices && `Prices (only quote these, never invent others): ${v.prices}`,
    v.samples && `How the owner writes. Match this voice, length and warmth, without copying sentences:\n${v.samples.slice(0, 4000)}`,
    v.neverSay && `Never say or do: ${v.neverSay}`,
    v.rules && `The owner's rules: ${v.rules}`,
    v.askFirst && `Hand these to the owner instead of deciding: ${v.askFirst}`,
  ].filter(Boolean);
  return parts.length ? `The owner's voice and rules:\n${parts.join("\n")}` : "";
}

export type SocialPlatform = "threads" | "x" | "linkedin" | "facebook" | "instagram" | "reddit";
export const SOCIAL_DOMAINS: Record<SocialPlatform, string[]> = {
  threads: ["threads.net", "threads.com"],
  x: ["x.com", "twitter.com"],
  linkedin: ["linkedin.com"],
  facebook: ["facebook.com"],
  instagram: ["instagram.com"],
  reddit: ["reddit.com"],
};

export type GrowthConfig = {
  /** Nothing runs on its own until the owner switches this on. Manual "Run now" works either way. */
  enabled: boolean;
  /** approve: every first email waits for the owner. auto: emails go out by themselves within the daily cap. */
  sendMode: "approve" | "auto";
  dailyEmailCap: number;
  /** Contact each company once, even when several people there are found. */
  oncePerDomain: boolean;
  social: { enabled: boolean; everyHours: number; platforms: SocialPlatform[]; keywords: string[] };
  founders: { enabled: boolean; everyHours: number; queries: string[]; perRun: number };
  /** Local businesses from OpenStreetMap, one place at a time in the order given: the first place is finished before the next starts. */
  local: { enabled: boolean; everyHours: number; places: string[]; categories: string[]; perRun: number };
  brands: { enabled: boolean; everyHours: number; queries: string[]; perRun: number };
  followUps: { enabled: boolean; afterDays: number; max: number };
  inbox: { enabled: boolean; everyMinutes: number };
  report: { enabled: boolean; time: string };
  /** A file from the library (such as the company profile PDF) attached to first emails. */
  attachmentId: string | null;
};

export const DEFAULT_GROWTH: GrowthConfig = {
  enabled: false,
  sendMode: "approve",
  dailyEmailCap: 25,
  oncePerDomain: true,
  social: { enabled: true, everyHours: 3, platforms: ["threads", "x", "linkedin", "facebook"], keywords: ["looking for an AR VR developer", "need a 3D product configurator", "need VR training for employees", "looking for a web AR agency"] },
  founders: { enabled: true, everyHours: 24, queries: ["AI startup founder India", "edtech startup founder India"], perRun: 5 },
  local: { enabled: true, everyHours: 24, places: ["Raipur, Chhattisgarh", "Bilaspur, Chhattisgarh", "Bhilai, Chhattisgarh"], categories: ["real_estate", "school", "clinic", "hotel", "furniture"], perRun: 10 },
  brands: { enabled: false, everyHours: 168, queries: ["AR VR hardware brand creator partnership program"], perRun: 3 },
  followUps: { enabled: true, afterDays: 4, max: 2 },
  inbox: { enabled: true, everyMinutes: 10 },
  report: { enabled: true, time: "00:00" },
  attachmentId: null,
};

const clamp = (n: unknown, lo: number, hi: number, d: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);

export async function getGrowthConfig(): Promise<GrowthConfig> {
  const s = await getSetting<Partial<GrowthConfig>>("growth", {});
  const d = DEFAULT_GROWTH;
  return {
    enabled: s.enabled ?? d.enabled,
    sendMode: s.sendMode === "auto" ? "auto" : "approve",
    dailyEmailCap: clamp(s.dailyEmailCap, 1, 200, d.dailyEmailCap),
    oncePerDomain: s.oncePerDomain ?? d.oncePerDomain,
    social: { ...d.social, ...s.social, everyHours: clamp(s.social?.everyHours, 1, 168, d.social.everyHours) },
    founders: { ...d.founders, ...s.founders, everyHours: clamp(s.founders?.everyHours, 1, 720, d.founders.everyHours), perRun: clamp(s.founders?.perRun, 1, 20, d.founders.perRun) },
    local: { ...d.local, ...s.local, everyHours: clamp(s.local?.everyHours, 1, 720, d.local.everyHours), perRun: clamp(s.local?.perRun, 1, 30, d.local.perRun) },
    brands: { ...d.brands, ...s.brands, everyHours: clamp(s.brands?.everyHours, 1, 720, d.brands.everyHours), perRun: clamp(s.brands?.perRun, 1, 10, d.brands.perRun) },
    followUps: { ...d.followUps, ...s.followUps, afterDays: clamp(s.followUps?.afterDays, 1, 30, d.followUps.afterDays), max: clamp(s.followUps?.max, 0, 3, d.followUps.max) },
    inbox: { ...d.inbox, ...s.inbox, everyMinutes: clamp(s.inbox?.everyMinutes, 2, 1440, d.inbox.everyMinutes) },
    report: { ...d.report, ...s.report, time: /^\d{2}:\d{2}$/.test(s.report?.time ?? "") ? s.report!.time : d.report.time },
    attachmentId: s.attachmentId ?? null,
  };
}

export type MailConfig = {
  user: string;
  password: string | null;
  fromName: string;
  fromEmail: string;
  smtp: { host: string; port: number; secure: boolean };
  imap: { host: string; port: number; secure: boolean };
  problem: string | null;
};

/** The owner's own mailbox. Gmail works with an app password; any provider with SMTP and IMAP works too. */
export async function getMailConfig(): Promise<MailConfig> {
  const s = await getSetting<{ user?: string; fromName?: string; fromEmail?: string; smtpHost?: string; smtpPort?: number; imapHost?: string; imapPort?: number }>("mail", {});
  const env = (k: string) => process.env[k]?.trim() || undefined;
  const user = env("MAIL_USER") || s.user || "";
  const password = env("MAIL_PASSWORD") || (await getSecret("mail.password"));
  const gmail = /@(gmail|googlemail)\.com$/i.test(user);
  const smtpPort = Number(env("SMTP_PORT")) || s.smtpPort || 465;
  const imapPort = Number(env("IMAP_PORT")) || s.imapPort || 993;
  const smtpHost = env("SMTP_HOST") || s.smtpHost || (gmail ? "smtp.gmail.com" : "");
  const imapHost = env("IMAP_HOST") || s.imapHost || (gmail ? "imap.gmail.com" : "");
  let problem: string | null = null;
  if (!user) problem = "Add the email address that sends outreach, under Leads and Outreach, then Setup.";
  else if (!password) problem = "Add the mailbox password. For Gmail, make an app password (Google Account, Security, App passwords).";
  else if (!smtpHost) problem = "Add the SMTP server of your mail provider.";
  return {
    user,
    password,
    fromName: s.fromName || "",
    fromEmail: s.fromEmail || user,
    smtp: { host: smtpHost, port: smtpPort, secure: env("SMTP_SECURE") ? env("SMTP_SECURE") === "true" : smtpPort === 465 },
    imap: { host: imapHost, port: imapPort, secure: env("IMAP_SECURE") ? env("IMAP_SECURE") === "true" : imapPort === 993 },
    problem,
  };
}
