import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { parseBody, route } from "@/lib/api";
import { getSecret, getSetting, getTavilyKey, getWhatsAppConfig, saveSecret, setSetting } from "@/lib/settings";
import { DEFAULT_GROWTH, getGrowthConfig, getMailConfig, getVoice, SOCIAL_DOMAINS } from "@/growth/config";
import { CLOSED, waLink } from "@/growth/engine";
import { PLACE_CATEGORIES } from "@/growth/sources";

const GROUPS: Record<string, string[]> = {
  todo: ["ready", "replied", "failed"],
  queued: ["approved", "reply_approved"],
  active: ["sent", "conversation"],
  closed: CLOSED,
};

export const GET = route(async (req) => {
  const db = await getDb();
  const url = new URL(req.url);
  const group = url.searchParams.get("group") ?? "todo";
  const kind = url.searchParams.get("kind");
  const statuses = GROUPS[group] ?? GROUPS.todo;
  const where = and(inArray(schema.leads.status, statuses), kind ? eq(schema.leads.kind, kind) : undefined, group === "closed" ? sql`not (${schema.leads.kind} = 'social' and ${schema.leads.reason} = 'Not a lead')` : undefined);
  const [cfg, voice, mail, tavily, wa, leads, runs, counts, files] = await Promise.all([
    getGrowthConfig(),
    getVoice(),
    getMailConfig(),
    getTavilyKey(),
    getWhatsAppConfig(),
    db.select().from(schema.leads).where(where).orderBy(desc(schema.leads.heat), desc(schema.leads.score), desc(schema.leads.updatedAt)).limit(200),
    db.select().from(schema.growthRuns).orderBy(desc(schema.growthRuns.startedAt)).limit(40),
    db.select({ status: schema.leads.status, n: sql<number>`count(*)::int` }).from(schema.leads).where(sql`not (${schema.leads.kind} = 'social' and ${schema.leads.reason} = 'Not a lead')`).groupBy(schema.leads.status),
    db.select({ id: schema.resources.id, title: schema.resources.title, mimeType: schema.resources.mimeType }).from(schema.resources).where(and(eq(schema.resources.status, "active"), isNotNull(schema.resources.storageKey))).orderBy(desc(schema.resources.updatedAt)).limit(100),
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c.n]));
  const groupCount = Object.fromEntries(Object.entries(GROUPS).map(([g, s]) => [g, s.reduce((a, x) => a + (byStatus[x] ?? 0), 0)]));
  const mailSaved = await getSetting<Record<string, unknown>>("mail", {});
  return {
    config: cfg,
    voice,
    mail: { user: mail.user, fromName: mail.fromName, fromEmail: mail.fromEmail, smtpHost: mailSaved.smtpHost ?? "", smtpPort: mailSaved.smtpPort ?? "", imapHost: mailSaved.imapHost ?? "", imapPort: mailSaved.imapPort ?? "", hasPassword: Boolean(await getSecret("mail.password")) || Boolean(process.env.MAIL_PASSWORD) },
    readiness: { search: tavily ? null : "Add a free Tavily key in Settings (Images, video, search and publishing) for social, founder and brand scans.", mail: mail.problem, whatsapp: wa.problem },
    leads: leads.map((l) => ({ ...l, waLink: l.channel === "whatsapp" || (!l.email && l.phone) ? waLink(l.phone, l.shortDraft || l.draft) : null })),
    runs,
    groupCount,
    categories: Object.entries(PLACE_CATEGORIES).map(([id, c]) => ({ id, label: c.label })),
    platforms: Object.keys(SOCIAL_DOMAINS),
    files: files.filter((f) => f.mimeType && /pdf|word|presentation|image/.test(f.mimeType)),
    defaults: DEFAULT_GROWTH,
  };
});

const list = z.array(z.string().trim().min(1).max(200)).max(30);
const configSchema = z.object({
  enabled: z.boolean(),
  sendMode: z.enum(["approve", "auto"]),
  dailyEmailCap: z.number().int().min(1).max(200),
  oncePerDomain: z.boolean(),
  social: z.object({ enabled: z.boolean(), everyHours: z.number().min(1).max(168), platforms: z.array(z.enum(["threads", "x", "linkedin", "facebook", "instagram", "reddit"])), keywords: list }),
  founders: z.object({ enabled: z.boolean(), everyHours: z.number().min(1).max(720), queries: list, perRun: z.number().int().min(1).max(20) }),
  local: z.object({ enabled: z.boolean(), everyHours: z.number().min(1).max(720), places: list, categories: z.array(z.string()).max(20), perRun: z.number().int().min(1).max(30) }),
  brands: z.object({ enabled: z.boolean(), everyHours: z.number().min(1).max(720), queries: list, perRun: z.number().int().min(1).max(10) }),
  followUps: z.object({ enabled: z.boolean(), afterDays: z.number().int().min(1).max(30), max: z.number().int().min(0).max(3) }),
  inbox: z.object({ enabled: z.boolean(), everyMinutes: z.number().int().min(2).max(1440) }),
  report: z.object({ enabled: z.boolean(), time: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM, for example 00:00.") }),
  attachmentId: z.string().uuid().nullable(),
});
const text = (max: number) => z.string().max(max);
const voiceSchema = z.object({ business: text(4000), offer: text(1000), prices: text(1000), samples: text(8000), neverSay: text(1000), rules: text(3000), askFirst: text(1000), senderName: text(200), emailFooter: text(1000) });
const mailSchema = z.object({
  user: z.string().trim().max(200).refine((v) => !v || /^[^@\s]+@[^@\s]+$/.test(v), "Enter a valid email address."),
  fromName: text(200),
  fromEmail: z.string().trim().max(200).refine((v) => !v || /^[^@\s]+@[^@\s]+$/.test(v), "Enter a valid email address."),
  smtpHost: text(200),
  smtpPort: z.union([z.number().int().min(1).max(65535), z.literal("")]),
  imapHost: text(200),
  imapPort: z.union([z.number().int().min(1).max(65535), z.literal("")]),
  password: z.string().max(500).optional(),
  clearPassword: z.boolean().optional(),
});

export const PUT = route(async (req) => {
  const body = await parseBody(req, z.object({ config: configSchema.optional(), voice: voiceSchema.optional(), mail: mailSchema.optional() }));
  if (body.config) await setSetting("growth", body.config);
  if (body.voice) await setSetting("voice", body.voice);
  if (body.mail) {
    const { password, clearPassword, ...rest } = body.mail;
    await setSetting("mail", { ...rest, smtpPort: rest.smtpPort || undefined, imapPort: rest.imapPort || undefined });
    if (password) await saveSecret("mail.password", password);
    if (clearPassword) await saveSecret("mail.password", null);
    // A new mailbox starts reading replies from now on.
    await setSetting("growth.imap", {});
  }
  return { ok: true };
});
